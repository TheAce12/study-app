import { createRoot } from 'react-dom/client'
import 'katex/dist/katex.min.css'
import 'mathlive/fonts.css'
import { MathfieldElement } from 'mathlive'
import App from './App'
import './styles.css'

// Fonts come from the bundled fonts.css; no sounds in the virtual keyboard.
MathfieldElement.fontsDirectory = null
MathfieldElement.soundsDirectory = null

createRoot(document.getElementById('root')!).render(<App />)
