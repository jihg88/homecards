import './storage/androidBridge'   // 必须最先执行：Android 端注入真实文件夹存储桥接
import { createRoot } from 'react-dom/client'
import App from './App'
import { DialogProvider } from './ui/Dialogs'
import './styles.css'

createRoot(document.getElementById('root')!).render(
  <DialogProvider>
    <App />
  </DialogProvider>,
)
