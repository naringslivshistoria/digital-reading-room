import jwt, { SignOptions } from 'jsonwebtoken'
import createHttpError from 'http-errors'
import crypto from 'crypto'

import hash from './hash'
import {
  getUser,
  updateResetToken,
  updateUserFailedLoginAttempts,
  updateUserLocked,
  updatePassword,
} from '../../common/adapters/userAdapter'
import config from '../../common/config'
import { hasPlatformAccess } from '../../common/platformAccess'

export const createToken = async (username: string, password: string) => {
  try {
    const user = await getUser(username)

    if (!user) {
      throw createHttpError(401, `Unknown user or invalid password.`)
    }

    if (user.locked === true) {
      throw createHttpError(403, `User locked: ${username}.`)
    }

    if (user.disabled === true) {
      throw createHttpError(403, `User disabled: ${username}.`)
    }

    if (user.passwordHash !== (await hash.hashPassword(password, user.salt))) {
      const fails = user.failedLoginAttempts + 1

      await updateUserFailedLoginAttempts(user.id, fails)

      if (fails >= config.auth.maxFailedLoginAttempts) {
        await updateUserLocked(user.id, true)
      }

      throw createHttpError(401, `Unknown user or invalid password.`)
    }

    await updateUserFailedLoginAttempts(user.id, 0)

    if (!hasPlatformAccess(user.platforms)) {
      throw createHttpError(403, `No access to the reading room: ${username}.`)
    }

    const signOptions: SignOptions = {
      expiresIn: config.auth.expiresIn,
    }

    const token = jwt.sign(
      {
        sub: user.id,
        username: user.username,
        role: user.role,
      },
      config.auth.secret,
      signOptions
    )

    return { token }
  } catch (error) {
    console.error(error)
    throw error
  }
}

export const createResetToken = async (email: string) => {
  const user = await getUser(email)

  if (!user) {
    throw new Error('User not found')
  }

  const token = crypto.randomBytes(32).toString('hex')

  await updateResetToken(user, token)

  return token
}

export const setPassword = async (
  email: string,
  resetToken: string,
  salt: string,
  hash: string
) => {
  const user = await getUser(email)

  if (!user) {
    throw new Error('User not found')
  }

  if (!user['reset_token']) {
    throw new Error('No password reset token')
  }

  if (user['reset_token_expires'] && Date.now() > user['reset_token_expires']) {
    throw new Error('Password reset token has expired')
  }

  if (user['reset_token'] !== resetToken) {
    throw new Error('Invalid reset token')
  }

  await updatePassword(user, salt, hash)
}

export const createVerificationToken = async (email: string) => {
  const user = await getUser(email)

  if (!user) {
    throw new Error('User not found')
  }

  const token = jwt.sign(
    {
      sub: user.id,
      email: user.username,
      purpose: 'email_verification',
    },
    config.auth.secret,
    {
      expiresIn: '1d',
    }
  )

  return token
}

export const verifyVerificationToken = async (token: string) => {
  try {
    const decoded = jwt.verify(token, config.auth.secret, {
      algorithms: ['HS256'],
    }) as jwt.JwtPayload

    if (decoded.purpose !== 'email_verification') {
      throw new Error('Invalid token purpose')
    }

    return {
      userId: decoded.sub,
      email: decoded.email,
    }
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      throw new Error('Verification token has expired')
    }
    throw new Error('Invalid verification token')
  }
}
