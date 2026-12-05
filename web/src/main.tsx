import { createRoot } from 'react-dom/client'
import App from './App'
import RunApp from './RunApp'
import './styles.css'

const config = (window as unknown as { __YOGA_SESSION_CONFIG__?: { activityMode?: string } }).__YOGA_SESSION_CONFIG__
const Screen = config?.activityMode === 'running' || new URLSearchParams(window.location.search).get('mode') === 'running' ? RunApp : App
document.title = Screen === RunApp ? 'Para · Run rhythm' : 'Para · Yoga coaching'
createRoot(document.getElementById('root')!).render(<Screen />)
