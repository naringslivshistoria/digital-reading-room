import axios from 'axios'
import { ocrNext } from '..'

const mockSearch = jest.fn()
const mockUpdate = jest.fn()

jest.mock('axios')
jest.mock('@elastic/elasticsearch', () => {
  return {
    Client: jest.fn(() => ({
      search: (...args: unknown[]) => mockSearch(...args),
      update: (...args: unknown[]) => mockUpdate(...args),
    })),
  }
})
jest.mock('../../../common/config', () => {
  return {
    __esModule: true,
    default: {
      logLevel: 'SILENT',
      comprimaUrl: 'http://adapter',
      ocrUrl: 'http://ocr',
      elasticSearch: { url: 'http://elastic', indexName: 'test' },
      ocr: { batchSize: 1, descriptionLanguage: 'sv', dpi: 200 },
    },
  }
})

const mockedAxios = axios as jest.MockedFunction<typeof axios> &
  jest.Mocked<typeof axios>

const ocrResponse = {
  data: {
    document: {
      filename: 'document.jpg',
      mime_type: 'image/jpeg',
      page_count: 1,
      pages: [{ page_index: 0, image_text: 'text', image_description: '' }],
      full_text: 'text',
    },
  },
}

// Answers the adapter's health check with each given value in turn, then keeps the last one.
const adapterIs = (...available: boolean[]) => {
  let checks = 0

  mockedAxios.get.mockImplementation(async (url: string) => {
    if (url === 'http://adapter/healthz') {
      const answer = available[Math.min(checks++, available.length - 1)]

      if (!answer) {
        throw new Error('Request failed with status code 500')
      }
    }

    return { data: {} }
  })
}

const attachment = {
  data: Buffer.from('file'),
  headers: { 'content-type': 'image/jpeg' },
}

const queued = (...ids: string[]) => {
  mockSearch.mockResolvedValue({
    hits: { hits: ids.map((id) => ({ _id: id })) },
  })
}

const savedStatuses = () =>
  mockUpdate.mock.calls.map(([update]) => update.doc.ocrStatus)

describe('ocrService', () => {
  describe('ocrNext', () => {
    let setTimeoutSpy: jest.SpyInstance

    beforeEach(() => {
      jest.spyOn(console, 'error').mockImplementation(() => undefined)

      // Makes the wait return at once.
      setTimeoutSpy = jest
        .spyOn(global, 'setTimeout')
        .mockImplementation((callback: () => void) => {
          callback()
          return 0 as unknown as NodeJS.Timeout
        })

      queued('1')
      mockUpdate.mockResolvedValue({})
      mockedAxios.mockResolvedValue(attachment)
      mockedAxios.post.mockResolvedValue(ocrResponse)
      adapterIs(true)
    })

    afterEach(() => {
      jest.restoreAllMocks()
      jest.clearAllMocks()
    })

    it('saves the OCR result', async () => {
      await expect(ocrNext()).resolves.toBe(1)

      expect(savedStatuses()).toEqual(['success'])
    })

    it('fetches attachments one at a time while OCR runs in parallel', async () => {
      queued('1', '2', '3')

      let fetching = 0
      let mostFetching = 0
      let recognizing = 0
      let mostRecognizing = 0
      const tick = () => new Promise((resolve) => setImmediate(resolve))

      mockedAxios.mockImplementation(async () => {
        mostFetching = Math.max(mostFetching, ++fetching)
        await tick()
        fetching--

        return attachment
      })
      mockedAxios.post.mockImplementation(async () => {
        mostRecognizing = Math.max(mostRecognizing, ++recognizing)
        // Stays busy until every attachment has been fetched.
        while (mockedAxios.mock.calls.length < 3) {
          await tick()
        }
        await tick()
        recognizing--

        return ocrResponse
      })

      await expect(ocrNext()).resolves.toBe(1)

      expect(mostFetching).toBe(1)
      expect(mostRecognizing).toBeGreaterThan(1)
      expect(savedStatuses()).toEqual(['success', 'success', 'success'])
    })

    it('marks the document as failed when OCR fails', async () => {
      mockedAxios.post.mockRejectedValue(new Error('OCR failed'))

      await expect(ocrNext()).resolves.toBe(1)

      expect(savedStatuses()).toEqual(['error'])
    })

    it('marks the document as failed when only its attachment cannot be fetched', async () => {
      queued('1', '2')
      mockedAxios.mockRejectedValueOnce(new Error('Request failed'))

      await expect(ocrNext()).resolves.toBe(1)

      expect(savedStatuses()).toEqual(['error', 'success'])
      expect(setTimeoutSpy).not.toHaveBeenCalled()
    })

    it('fetches nothing and waits when the adapter is not available', async () => {
      adapterIs(false)

      await expect(ocrNext()).resolves.toBe(0)

      expect(mockSearch).not.toHaveBeenCalled()
      expect(mockedAxios).not.toHaveBeenCalled()
      expect(mockUpdate).not.toHaveBeenCalled()
      expect(setTimeoutSpy).toHaveBeenCalledWith(expect.any(Function), 300000)
    })

    it('leaves the rest of the batch unmarked when the adapter stops answering', async () => {
      queued('1', '2', '3')
      mockedAxios.mockRejectedValue(new Error('Request failed'))
      adapterIs(true, false)

      await expect(ocrNext()).resolves.toBe(1)

      expect(mockedAxios).toHaveBeenCalledTimes(1)
      expect(mockUpdate).not.toHaveBeenCalled()
    })

    it('fetches again in the next batch when the adapter is back', async () => {
      mockedAxios.mockRejectedValueOnce(new Error('Request failed'))
      adapterIs(true, false, true)

      await ocrNext()
      await expect(ocrNext()).resolves.toBe(1)

      expect(savedStatuses()).toEqual(['success'])
    })
  })
})
