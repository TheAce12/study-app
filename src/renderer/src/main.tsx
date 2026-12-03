import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter/opsz.css'
import 'katex/dist/katex.min.css'
import 'mathlive/fonts.css'
import { MathfieldElement } from 'mathlive'
import App from './App'
import { CaptureOverlay } from './components/CaptureOverlay'
import './styles.css'

// Fonts come from the bundled fonts.css; no sounds in the virtual keyboard.
MathfieldElement.fontsDirectory = null
MathfieldElement.soundsDirectory = null

// Glass window (Windows acrylic) or solid background: the stylesheet tints accordingly.
window.api.platform().then((p) => {
  document.body.classList.toggle('glass', p.glass)
  document.body.classList.toggle('solid', !p.glass)
}).catch(() => document.body.classList.add('solid'))

// The quick-capture overlay window loads the same bundle on the "#capture" route.
const capture = location.hash === '#capture'
if (capture) document.body.classList.add('capture-mode')
createRoot(document.getElementById('root')!).render(capture ? <CaptureOverlay /> : <App />)
