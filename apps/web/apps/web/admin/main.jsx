import React from 'react';
import { createRoot } from 'react-dom/client';
import { AdminApp } from './App';
import '../src/fonts/fonts.css';
import './admin.css';
import './theme.css';

createRoot(document.getElementById('admin-root')).render(
	<React.StrictMode>
		<AdminApp />
	</React.StrictMode>
);
