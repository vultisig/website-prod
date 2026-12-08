import mongoose, { Schema, Model } from 'mongoose'

/** Admin login attempts counted in one rate-limit window; `_id` is the limiter key. */
export type LoginAttemptWindow = {
  _id: string
  count: number
  expiresAt: Date
}

const LoginAttemptSchema = new Schema<LoginAttemptWindow>({
  _id: { type: String, required: true },
  count: { type: Number, required: true },
  expiresAt: { type: Date, required: true, expires: 0 },
})

const LoginAttempt: Model<LoginAttemptWindow> =
  mongoose.models.LoginAttempt ||
  mongoose.model<LoginAttemptWindow>('LoginAttempt', LoginAttemptSchema)

export default LoginAttempt
