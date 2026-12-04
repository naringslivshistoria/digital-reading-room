import { Client } from '@elastic/elasticsearch'
import axios from 'axios'
import FormData from 'form-data'
import config from '../../common/config'
import log from '../../common/log'

interface OcrApiResponse {
  document: {
    filename: string
    mime_type: string
    page_count: number
    pages: Array<{
      page_index: number
      image_text: string
      image_description: string
    }>
    full_text: string
    transcription?: {
      model: string
      ocr_mode: string
      ocr_version: string
      dpi: number | null
      processed_at: string
    }
  }
}

const client = new Client({
  node: config.elasticSearch.url,
})

const MAX_ATTACHMENT_SIZE = 100000000

const supportedFormats = [
  'image/jpg',
  'image/jpeg',
  'image/png',
  'image/gif',
  'application/pdf',
  'image/tif',
  'image/tiff',
  'image/webp',
]

const getExtension = (mimeType: string): string => {
  const map: Record<string, string> = {
    'application/pdf': 'pdf',
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/gif': 'gif',
    'image/tiff': 'tiff',
    'image/webp': 'webp',
  }
  return map[mimeType.toLowerCase()] || 'bin'
}

const delay = async (time: number) => {
  return new Promise((resolve) => setTimeout(resolve, time))
}

const isAdapterAvailable = async () => {
  try {
    await axios.get(`${config.comprimaUrl}/healthz`, { timeout: 60000 })
    return true
  } catch (error) {
    const reason = axios.isAxiosError(error) ? error.message : String(error)
    log.error(`Comprima adapter not available: ${reason}`)
    return false
  }
}

// Set when the adapter stops answering, so the rest of the batch is left for a later attempt.
let adapterUnavailable = false

// Comprima handles few requests at a time, so attachments are fetched one by one while OCR runs in parallel.
let attachmentQueue: Promise<unknown> = Promise.resolve()

const fetchAttachment = async (documentId: string) => {
  const url = `${config.comprimaUrl}/document/${documentId}/attachment`
  const response = await axios({
    method: 'get',
    url: url,
    responseType: 'arraybuffer',
  })
  return response
}

const getAttachment = (documentId: string) => {
  const attachment = attachmentQueue.then(async () => {
    if (adapterUnavailable) {
      throw new Error('Comprima adapter not available')
    }

    try {
      return await fetchAttachment(documentId)
    } catch (error) {
      adapterUnavailable = !(await isAdapterAvailable())
      throw error
    }
  })

  attachmentQueue = attachment.catch(() => undefined)

  return attachment
}

const callOcrApi = async (
  fileData: ArrayBuffer,
  contentType: string
): Promise<OcrApiResponse> => {
  log.info(`Sending attachment of type ${contentType} to OCR API`)

  const form = new FormData()
  form.append('file', Buffer.from(fileData), {
    filename: `document.${getExtension(contentType)}`,
    contentType: contentType,
  })
  form.append(
    'config_json',
    JSON.stringify({
      description_language: config.ocr.descriptionLanguage,
      dpi: config.ocr.dpi,
    })
  )

  const response = await axios.post(`${config.ocrUrl}/ocr`, form, {
    headers: form.getHeaders(),
    timeout: 1800000,
  })

  return response.data as OcrApiResponse
}

const saveOcrData = async (
  documentId: string,
  ocrResponse: OcrApiResponse
) => {
  const { document } = ocrResponse

  const ocrContent = document.full_text
  const ocrDescription = document.pages
    .map((page) => page.image_description)
    .filter(Boolean)
    .join('\n')
  const ocrMetadata = JSON.stringify({
    filename: document.filename,
    mime_type: document.mime_type,
    page_count: document.page_count,
    pages: document.pages.map((page) => ({
      page_index: page.page_index,
      image_text: page.image_text,
    })),
  })

  await client.update({
    id: documentId,
    index: config.elasticSearch.indexName,
    doc: {
      ocrContent,
      ocrDescription,
      ocrMetadata,
      ocrStatus: 'success',
      ocrModel: document.transcription?.model,
      ocrProcessedAt: document.transcription?.processed_at,
      ocrVersion: document.transcription?.ocr_version,
      ocrMode: document.transcription?.ocr_mode,
      ocrDpi: document.transcription?.dpi,
    },
  })
}

const markAsFailed = async (documentId: string) => {
  await client.update({
    id: documentId,
    index: config.elasticSearch.indexName,
    doc: {
      ocrStatus: 'error',
    },
  })
}

const markAsTooLarge = async (documentId: string) => {
  await client.update({
    id: documentId,
    index: config.elasticSearch.indexName,
    doc: {
      ocrStatus: 'too_large',
    },
  })
}

const isOcrApiAvailable = async () => {
  try {
    await axios.get(`${config.ocrUrl}/ready`, { timeout: 10000 })
    return true
  } catch (error) {
    const reason = axios.isAxiosError(error)
      ? (error.response?.data?.detail ?? error.message)
      : String(error)
    log.error(`OCR API not ready: ${reason}`)
    return false
  }
}

const processDocument = async (documentId: string) => {
  let attachmentRetrieved = false

  try {
    log.info(`Processing ${documentId}`)
    const attachment = await getAttachment(documentId)
    attachmentRetrieved = true
    log.info(`Retrieved attachment, size: ${attachment.data.length}`)

    if (attachment.data.length >= MAX_ATTACHMENT_SIZE) {
      log.warn(`Attachment too large: ${attachment.data.length}`)
      await markAsTooLarge(documentId)
      return true
    }

    const ocrResponse = await callOcrApi(
      attachment.data,
      attachment.headers['content-type']
    )
    log.info('OCR complete')

    await saveOcrData(documentId, ocrResponse)
    return true
  } catch (error) {
    log.error('OCR failed', error as object)

    // The document is not the problem when the adapter is down, so leave it for a later attempt.
    if (!attachmentRetrieved && adapterUnavailable) {
      return null
    }

    await markAsFailed(documentId)
    return false
  }
}

export const ocrNext = async () => {
  if (!(await isOcrApiAvailable())) {
    log.error('OCR API not available, stopping')
    return null
  }

  // Sending more requests to a Comprima that is not answering keeps it from recovering.
  if (!(await isAdapterAvailable())) {
    log.error('Comprima adapter not available, waiting five minutes')
    await delay(5 * 60 * 1000)
    return 0
  }

  adapterUnavailable = false

  const next = await client.search({
    index: config.elasticSearch.indexName,
    from: 0,
    size: config.ocr.batchSize,
    query: {
      bool: {
        must_not: {
          exists: {
            field: 'ocrStatus',
          },
        },
        must: {
          bool: {
            should: [
              {
                terms: { 'fields.format.value.keyword': supportedFormats },
              },
              {
                match: { 'pages.pageType': 'image' },
              },
              {
                match: { 'fields.filename.value': '*.jpg' },
              },
              {
                match: { 'fields.filename.value': '*.jpeg' },
              },
              {
                match: { 'fields.filename.value': '*.gif' },
              },
              {
                match: { 'fields.filename.value': '*.tif' },
              },
              {
                match: { 'fields.filename.value': '*.tiff' },
              },
              {
                match: { 'fields.filename.value': '*.pdf' },
              },
              {
                match: { 'fields.filename.value': '*.png' },
              },
            ],
          },
        },
      },
    },
  })

  if (next.hits.hits.length === 0) {
    log.info('No more documents to process')
    return null
  } else {
    log.info(`Found ${next.hits.hits.length}`)
  }

  const ocrTasks = next.hits.hits.map((document) => {
    log.info(`Queuing ${document._id}`)
    return processDocument(document._id as string)
  })

  await Promise.all(ocrTasks)

  log.info('Batch done')

  return 1
}
