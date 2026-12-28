import '@fontsource-variable/gabarito/index.css'
import '@fontsource-variable/onest/index.css'
import './styles/app.css'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { App } from './app/App'
import { boot } from './app/runtime'
import { describeBoot } from './app/splash'
import { warmGlass } from './lib/glass-ready'

const root = document.getElementById('root')
if (!root) throw new Error('Elemento #root ausente')
describeBoot(boot)
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
warmGlass()
void boot.start()
