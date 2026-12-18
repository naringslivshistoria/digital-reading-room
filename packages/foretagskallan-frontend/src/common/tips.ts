import tips1 from '../assets/tips/tips-1.jpg'
import tips2 from '../assets/tips/tips-2.jpg'
import tips3 from '../assets/tips/tips-3.jpg'

// The tips are fixed content for now: each one opens as a PDF in the viewer.
export interface Tip {
  id: string
  tag: 'Källhänvisning' | 'Sökteknik'
  title: string
  excerpt: string
  pages: number
  image: string
}

export const TIPS: Tip[] = [
  {
    id: 'referensstil',
    tag: 'Källhänvisning',
    title: 'Svårt att välja referensstil? Vi visar vilka som används och när',
    excerpt:
      'APA, Harvard eller Oxford? Här får du en översikt över de vanligaste referensstilarna och när du ska använda vilken.',
    pages: 4,
    image: tips1,
  },
  {
    id: 'harvard',
    tag: 'Källhänvisning',
    title: 'Så här refererar man källor enligt Harvards system',
    excerpt:
      'Steg för steg: så skriver du hänvisningar i löptexten och en korrekt källförteckning enligt Harvard.',
    pages: 4,
    image: tips2,
  },
  {
    id: 'prompts',
    tag: 'Sökteknik',
    title: 'Hur skriver man bättre prompts till en AI-arkivarie?',
    excerpt:
      'Ställ tydliga frågor, avgränsa tid och plats och be om källor – så får du bättre svar från AI-arkivarien.',
    pages: 4,
    image: tips3,
  },
]
