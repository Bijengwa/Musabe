import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import './index.css';
import './prefs'; // look and language from this device, before the first paint
import App from './App.jsx';
import { AuthProvider } from './auth/AuthContext';
import { ConfirmProvider, ToastProvider } from './components/ui';

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <ConfirmProvider><AuthProvider>
          <App />
        </AuthProvider></ConfirmProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
