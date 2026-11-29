import { createRoot } from 'react-dom/client';
import { App } from './ui/App';
import './index.css';

// Sem StrictMode: o loop do jogo e a ponte de eventos são recursos únicos.
createRoot(document.getElementById('root')!).render(<App />);
