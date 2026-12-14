import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { ThemeProvider } from './context/ThemeContext.tsx';
import { FeedbackHost } from './components/common/Feedback.tsx';
import { LocaleProvider } from './i18n/LocaleContext.tsx';
import { AuthProvider } from './auth/AuthContext.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <LocaleProvider>
      <ThemeProvider>
        <AuthProvider>
          <App />
        </AuthProvider>
        <FeedbackHost />
      </ThemeProvider>
    </LocaleProvider>
  </StrictMode>,
);

