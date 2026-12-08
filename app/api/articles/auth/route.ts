import { NextRequest, NextResponse } from 'next/server'
import { createAuthToken, verifyAuthToken } from '@/lib/auth'
import connectDB from '@/lib/mongodb'
import LoginAttempt from '@/lib/models/LoginAttempt'

const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD

const json = (data: any, status = 200) => NextResponse.json(data, { status })
const error = (message: string, status = 500) => json({ message }, status)

const WINDOW_MS = 15 * 60 * 1000
const MAX_ATTEMPTS_PER_IP = 5
const MAX_ATTEMPTS_GLOBAL = 30
const GLOBAL_KEY = 'global'

// Lets a locked instance answer 429 without a DB write per request during a flood.
let globalLockedUntil = 0

const ipKey = (ip: string) => `ip:${ip}`

async function consumeAttempt(key: string, max: number): Promise<{ allowed: boolean; expiresAt: Date }> {
  const now = new Date()
  const windowOpen = { $gt: ['$expiresAt', now] }
  const attempts = await LoginAttempt.findOneAndUpdate(
    { _id: key },
    [{
      $set: {
        count: { $cond: [windowOpen, { $add: ['$count', 1] }, 1] },
        expiresAt: { $cond: [windowOpen, '$expiresAt', new Date(now.getTime() + WINDOW_MS)] },
      },
    }],
    { upsert: true, returnDocument: 'after', lean: true, updatePipeline: true },
  )
  if (!attempts) throw new Error(`Rate-limit upsert returned no document for ${key}`)
  return { allowed: attempts.count <= max, expiresAt: attempts.expiresAt }
}

async function checkRateLimit(ip: string): Promise<boolean> {
  if (Date.now() < globalLockedUntil) return false

  await connectDB()
  const [globalWindow, ipWindow] = await Promise.all([
    consumeAttempt(GLOBAL_KEY, MAX_ATTEMPTS_GLOBAL),
    consumeAttempt(ipKey(ip), MAX_ATTEMPTS_PER_IP),
  ])
  if (!globalWindow.allowed) globalLockedUntil = globalWindow.expiresAt.getTime()
  return globalWindow.allowed && ipWindow.allowed
}

export async function POST(req: NextRequest) {
  const { password } = await req.json()

  if (!password) return error('Password is required', 400)
  if (!ADMIN_PASSWORD) return error('Server configuration error', 500)

  const ip = req.headers.get('x-forwarded-for') || req.headers.get('x-real-ip') || 'unknown'
  if (!(await checkRateLimit(ip))) return error('Too many attempts. Try again in 15 minutes.', 429)

  if (password !== ADMIN_PASSWORD) return error('Incorrect password', 401)

  const token = await createAuthToken()
  const response = json({ success: true })

  response.cookies.set('admin_token', token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    maxAge: 60 * 60 * 24,
  })

  await LoginAttempt.deleteOne({ _id: ipKey(ip) })
  return response
}

export async function GET(req: NextRequest) {
  const token = req.cookies.get('admin_token')?.value
  const authenticated = token ? await verifyAuthToken(token) : false
  return json({ authenticated }, authenticated ? 200 : 401)
}
