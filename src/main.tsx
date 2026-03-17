import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/global.css'
import App from './App'
import { preloadWorker } from './services/pdfRenderer'

// Eagerly warm up the PDF render worker so pdf.js is already downloaded
// by the time the user uploads their first floor plan.
preloadWorker()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
