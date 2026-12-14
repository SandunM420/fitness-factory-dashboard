import React from 'react';
import { createRoot } from 'react-dom/client';
import { MantineProvider } from '@mantine/core';
import { ModalsProvider } from '@mantine/modals';
import { Notifications } from '@mantine/notifications';
import '@mantine/core/styles.css';
import '@mantine/notifications/styles.css';
import '@mantine/dates/styles.css';
import App from './App.jsx';
import ProductStudioPage from './pages/ProductStudioPage.jsx';
import { theme } from './theme.js';
// After Mantine's CSS so the few app-wide rules in it win.
import './styles.css';

// Preview-only standalone view of the Products prototype (Milestone 1 review).
// Opened with ?demo=products — it renders the prototype on its own, with no
// login and no database, using sample data. It writes nothing and exposes no
// real data (the one catalogue fetch fails closed to sample data). Remove this
// branch once Products is wired into the authenticated admin.
const demoMode = new URLSearchParams(window.location.search).get('demo') === 'products';

createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <MantineProvider theme={theme} defaultColorScheme="dark">
      <Notifications position="top-right" />
      <ModalsProvider>
        {demoMode
          ? <div style={{ maxWidth: 1200, margin: '0 auto', padding: '24px 16px' }}><ProductStudioPage /></div>
          : <App />}
      </ModalsProvider>
    </MantineProvider>
  </React.StrictMode>,
);
