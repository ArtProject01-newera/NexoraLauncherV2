import {createRoot} from 'react-dom/client';
import {installAndroidBridgeAdapter} from './bridge/androidBridge.ts';
import App from './App.tsx';
import './index.css';

installAndroidBridgeAdapter();

createRoot(document.getElementById('root')!).render(<App />);
