import request from 'supertest'
import Koa from 'koa'
import KoaRouter from '@koa/router'
import bodyParser from '@koa/bodyparser'
import { routes } from '../index'
import hash from '../hash'
import * as jwt from '../jwt'
import * as userAdapter from '../../../common/adapters/userAdapter'
import * as smtpAdapter from '../../../common/adapters/smtpAdapter'
import dotenv from 'dotenv'

dotenv.config()

const app = new Koa()

app.use(bodyParser())

const router = new KoaRouter()
routes(router)
app.use(router.routes())

jest.mock('../../../common/config', () => {
  return {
    __esModule: true,
    default: {
      postgres: {
        host: 'postgreshost',
        user: 'foo',
        password: 'bar',
        database: 'xyzdb',
        port: 6666,
      },
      smtp: {},
      auth: {
        secret: 'test-secret',
        expiresIn: '1h',
        maxFailedLoginAttempts: 5,
      },
      createAccount: {
        resetPasswordUrl: 'https://reset',
        notificationEmailRecipient: 'foo bar',
      },
    },
  }
})

describe('authenticationService', () => {
  describe('GET /auth/generatehash', () => {
    it('kräver en query-parameter för lösenord', async () => {
      const res = await request(app.callback()).get('/auth/generatehash')
      expect(res.status).toBe(400)
      expect(res.body.errorMessage).toBe('Missing parameter: password')
    })

    it('genererar en salt och hash', async () => {
      const mockResolve = {
        salt: 'salt1234',
        password: 'hash5678',
      }
      const hashSpy = jest
        .spyOn(hash, 'createSaltAndHash')
        .mockResolvedValue(mockResolve)
      await request(app.callback()).get('/auth/generatehash?password=abc1337')
      expect(hashSpy).toBeCalledWith('abc1337')
    })

    it('returnerar en salt och hash', async () => {
      const mockResolve = {
        salt: 'salt1234',
        password: 'hash5678',
      }
      jest.spyOn(hash, 'createSaltAndHash').mockResolvedValue(mockResolve)
      const res = await request(app.callback()).get(
        '/auth/generatehash?password=abc1337'
      )
      expect(res.status).toBe(200)
      expect(res.body).toEqual({
        salt: mockResolve.salt,
        password: mockResolve.password,
      })
    })
  })

  describe('POST /auth/login', () => {
    it('kräver användarnamn och lösenord', async () => {
      const res = await request(app.callback()).post('/auth/login')
      expect(res.status).toBe(400)
      expect(res.body.errorMessage).toBe(
        'Missing parameter(s): username, password'
      )
    })

    it('anropar createToken med användarnamn och lösenord', async () => {
      const token = 'abc123'
      const jwtSpy = jest.spyOn(jwt, 'createToken').mockResolvedValue({ token })

      const res = await request(app.callback()).post('/auth/login').send({
        username: 'foo',
        password: 'bar',
      })

      expect(jwtSpy).toBeCalledWith('foo', 'bar')
      expect(res.status).toBe(200)
      expect(res.body).toEqual({ message: 'Login successful' })
    })

    it('sätter readingroom-cookien men ingen sessionscookie vid lyckad inloggning', async () => {
      const token = 'abc123'
      jest.spyOn(jwt, 'createToken').mockResolvedValue({ token })

      const res = await request(app.callback()).post('/auth/login').send({
        username: 'foo',
        password: 'bar',
      })

      expect(res.headers['set-cookie']).toBeDefined()
      const cookies = res.headers['set-cookie'] as unknown as string[]
      expect(cookies.some((cookie) => cookie.includes('readingroom'))).toBe(true)
      expect(cookies.some((cookie) => cookie.includes('koa.sess'))).toBe(false)
    })
  })

  describe('POST /auth/create-account', () => {
    it('requires username, firstname, lastname and password', async () => {
      const res = await request(app.callback()).post('/auth/create-account')

      expect(res.status).toBe(400)
      expect(res.body.errorMessage).toBe(
        'Missing parameter(s): username, firstName, lastName, password'
      )
    })
    it('calls createUser with the correct parameters', async () => {
      const mockHash = {
        password: 'hashedPassword123',
        salt: 'salt123',
      }

      const createAccountSpy = jest
        .spyOn(userAdapter, 'createUser')
        .mockImplementation(async () => {
          return Promise.resolve()
        })

      const hashSpy = jest
        .spyOn(hash, 'createSaltAndHash')
        .mockResolvedValue(mockHash)

      await request(app.callback()).post('/auth/create-account').send({
        username: 'foo',
        firstName: 'bar',
        lastName: 'barsson',
        organization: 'FooBar AB',
        password: 'securePassword123',
      })

      expect(createAccountSpy).toBeCalledWith({
        username: 'foo',
        firstName: 'bar',
        lastName: 'barsson',
        depositors: 'Föreningen Stockholms Företagsminnen',
        organization: 'FooBar AB',
        role: 'User',
        password_hash: mockHash.password,
        salt: mockHash.salt,
        disabled: true,
      })

      expect(hashSpy).toHaveBeenCalledWith('securePassword123')
    })

    it('anropar rätt beroenden', async () => {
      const createAccountSpy = jest
        .spyOn(userAdapter, 'createUser')
        .mockImplementation(async () => {
          return Promise.resolve()
        })

      const hashSpy = jest
        .spyOn(hash, 'createSaltAndHash')
        .mockResolvedValue({ password: 'hash', salt: 'salt' })

      const createVerificationTokenSpy = jest
        .spyOn(jwt, 'createVerificationToken')
        .mockResolvedValue('verification-token-123')

      const sendMailSpy = jest
        .spyOn(smtpAdapter, 'sendEmail')
        .mockImplementation(() => Promise.resolve())

      await request(app.callback()).post('/auth/create-account').send({
        username: 'foo',
        firstName: 'bar',
        lastName: 'barsson',
        organization: 'FooBar AB',
        password: 'securePassword123',
      })

      expect(createAccountSpy).toHaveBeenCalled()
      expect(hashSpy).toHaveBeenCalled()
      expect(createVerificationTokenSpy).toHaveBeenCalled()
      expect(sendMailSpy).toBeCalledTimes(2)
    })
  })

  describe('POST /auth/verify-account', () => {
    it('verifierar konto och aktiverar det', async () => {
      const verifyTokenSpy = jest
        .spyOn(jwt, 'verifyVerificationToken')
        .mockResolvedValue({
          userId: '1',
          email: 'foo@example.com',
        })

      const getUserSpy = jest.spyOn(userAdapter, 'getUser').mockResolvedValue({
        id: 1,
        username: 'foo@example.com',
      })

      const updateUserDisabledSpy = jest
        .spyOn(userAdapter, 'updateUserDisabled')
        .mockResolvedValue()
      const sendMailSpy = jest
        .spyOn(smtpAdapter, 'sendEmail')
        .mockResolvedValue()

      const response = await request(app.callback())
        .post('/auth/verify-account')
        .send({
          username: 'foo@example.com',
          verificationToken: 'valid-token-123',
        })

      expect(response.status).toBe(200)
      expect(updateUserDisabledSpy).toBeCalledWith(1, false)
      expect(sendMailSpy).toHaveBeenCalled()

      verifyTokenSpy.mockRestore()
      getUserSpy.mockRestore()
      updateUserDisabledSpy.mockRestore()
      sendMailSpy.mockRestore()
    })

    it('hanterar ogiltiga verifieringsförsök', async () => {
      const verifyTokenSpy = jest
        .spyOn(jwt, 'verifyVerificationToken')
        .mockRejectedValue(new Error('Invalid verification token'))

      const response = await request(app.callback())
        .post('/auth/verify-account')
        .send({
          username: 'foo@example.com',
          verificationToken: 'invalid-token',
        })

      expect(response.status).toBe(400)
      expect(response.body).toHaveProperty('error')
      verifyTokenSpy.mockRestore()
    })
  })

  describe('POST /auth/send-reset-password-link', () => {
    const token = 'reset-token-abc123'
    const expectedLink = `https://reset?email=foo%40example.com&token=${token}`

    it('returnerar inte återställningstoken i svaret', async () => {
      const createResetTokenSpy = jest
        .spyOn(jwt, 'createResetToken')
        .mockResolvedValue(token)
      const sendMailSpy = jest
        .spyOn(smtpAdapter, 'sendEmail')
        .mockResolvedValue()

      const res = await request(app.callback())
        .post('/auth/send-reset-password-link')
        .send({ email: 'Foo@Example.com' })

      expect(res.status).toBe(200)
      expect(res.text).not.toContain(token)

      createResetTokenSpy.mockRestore()
      sendMailSpy.mockRestore()
    })

    it('bygger länken från resetPasswordUrl och ignorerar referer', async () => {
      const createResetTokenSpy = jest
        .spyOn(jwt, 'createResetToken')
        .mockResolvedValue(token)
      const sendMailSpy = jest
        .spyOn(smtpAdapter, 'sendEmail')
        .mockResolvedValue()
      sendMailSpy.mockClear()

      const res = await request(app.callback())
        .post('/auth/send-reset-password-link')
        .query({ referer: 'https://evil.example' })
        .set('Referer', 'https://evil.example')
        .send({ email: 'Foo@Example.com' })

      expect(res.status).toBe(200)
      expect(sendMailSpy).toHaveBeenCalledTimes(1)
      const [, , body, htmlBody] = sendMailSpy.mock.calls[0]
      expect(body).toContain(expectedLink)
      expect(body).not.toContain('evil.example')
      expect(htmlBody).toContain(expectedLink)
      expect(htmlBody).not.toContain('evil.example')

      createResetTokenSpy.mockRestore()
      sendMailSpy.mockRestore()
    })

    it('bygger välkomstlänken från resetPasswordUrl och ignorerar referer', async () => {
      const createResetTokenSpy = jest
        .spyOn(jwt, 'createResetToken')
        .mockResolvedValue(token)
      const sendMailSpy = jest
        .spyOn(smtpAdapter, 'sendEmail')
        .mockResolvedValue()
      sendMailSpy.mockClear()

      const res = await request(app.callback())
        .post('/auth/send-reset-password-link')
        .query({ new: 'true', referer: 'https://evil.example' })
        .set('Referer', 'https://evil.example')
        .send({ email: 'Foo@Example.com' })

      expect(res.status).toBe(200)
      expect(sendMailSpy).toHaveBeenCalledTimes(1)
      const [, subject, body, htmlBody] = sendMailSpy.mock.calls[0]
      expect(subject).toBe('Välkommen till den Digitala läsesalen')
      expect(body).toContain(expectedLink)
      expect(body).not.toContain('evil.example')
      expect(htmlBody).toContain(expectedLink)
      expect(htmlBody).not.toContain('evil.example')

      createResetTokenSpy.mockRestore()
      sendMailSpy.mockRestore()
    })

    it('sparar återställningstoken innan svaret skickas', async () => {
      let tokenSaved = false
      const getUserSpy = jest.spyOn(userAdapter, 'getUser').mockResolvedValue({
        id: 1,
        username: 'foo@example.com',
      })
      const updateResetTokenSpy = jest
        .spyOn(userAdapter, 'updateResetToken')
        .mockImplementation(
          () =>
            new Promise((resolve) =>
              setTimeout(() => {
                tokenSaved = true
                resolve()
              }, 50)
            )
        )
      const sendMailSpy = jest
        .spyOn(smtpAdapter, 'sendEmail')
        .mockResolvedValue()

      const res = await request(app.callback())
        .post('/auth/send-reset-password-link')
        .send({ email: 'Foo@Example.com' })

      expect(res.status).toBe(200)
      expect(tokenSaved).toBe(true)

      getUserSpy.mockRestore()
      updateResetTokenSpy.mockRestore()
      sendMailSpy.mockRestore()
    })
  })

  describe('POST /auth/reset-password', () => {
    it('avvisar en utgången återställningstoken', async () => {
      jest
        .spyOn(hash, 'createSaltAndHash')
        .mockResolvedValue({ password: 'hash', salt: 'salt' })
      const getUserSpy = jest.spyOn(userAdapter, 'getUser').mockResolvedValue({
        id: 1,
        username: 'foo@example.com',
        reset_token: 'reset-token-abc123',
        reset_token_expires: new Date(Date.now() - 24 * 60 * 60 * 1000),
      })
      const updatePasswordSpy = jest
        .spyOn(userAdapter, 'updatePassword')
        .mockResolvedValue()
      updatePasswordSpy.mockClear()

      const res = await request(app.callback())
        .post('/auth/reset-password')
        .send({
          email: 'foo@example.com',
          token: 'reset-token-abc123',
          password: 'newPassword123',
        })

      expect(res.status).toBe(400)
      expect(updatePasswordSpy).not.toHaveBeenCalled()

      getUserSpy.mockRestore()
      updatePasswordSpy.mockRestore()
    })

    it('sätter lösenordet med en giltig återställningstoken', async () => {
      jest
        .spyOn(hash, 'createSaltAndHash')
        .mockResolvedValue({ password: 'hash', salt: 'salt' })
      const getUserSpy = jest.spyOn(userAdapter, 'getUser').mockResolvedValue({
        id: 1,
        username: 'foo@example.com',
        reset_token: 'reset-token-abc123',
        reset_token_expires: new Date(Date.now() + 24 * 60 * 60 * 1000),
      })
      const updatePasswordSpy = jest
        .spyOn(userAdapter, 'updatePassword')
        .mockResolvedValue()
      updatePasswordSpy.mockClear()

      const res = await request(app.callback())
        .post('/auth/reset-password')
        .send({
          email: 'foo@example.com',
          token: 'reset-token-abc123',
          password: 'newPassword123',
        })

      expect(res.status).toBe(200)
      expect(updatePasswordSpy).toHaveBeenCalled()

      getUserSpy.mockRestore()
      updatePasswordSpy.mockRestore()
    })

    it('sparar lösenordet innan svaret skickas', async () => {
      let passwordSaved = false
      jest
        .spyOn(hash, 'createSaltAndHash')
        .mockResolvedValue({ password: 'hash', salt: 'salt' })
      const getUserSpy = jest.spyOn(userAdapter, 'getUser').mockResolvedValue({
        id: 1,
        username: 'foo@example.com',
        reset_token: 'reset-token-abc123',
        reset_token_expires: new Date(Date.now() + 24 * 60 * 60 * 1000),
      })
      const updatePasswordSpy = jest
        .spyOn(userAdapter, 'updatePassword')
        .mockImplementation(
          () =>
            new Promise((resolve) =>
              setTimeout(() => {
                passwordSaved = true
                resolve()
              }, 50)
            )
        )

      const res = await request(app.callback())
        .post('/auth/reset-password')
        .send({
          email: 'foo@example.com',
          token: 'reset-token-abc123',
          password: 'newPassword123',
        })

      expect(res.status).toBe(200)
      expect(passwordSaved).toBe(true)

      getUserSpy.mockRestore()
      updatePasswordSpy.mockRestore()
    })
  })
})
