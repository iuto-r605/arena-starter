// URL de l'API : paramètre ?api=… de la page, sinon http://localhost:3000.
// Exemple : http://localhost:8080/?api=http://localhost:4000#/spectateur
const fromQuery = new URLSearchParams(window.location.search).get('api');

export const API_URL = (fromQuery || 'http://localhost:3000').replace(/\/+$/, '');

/** ws://… ou wss://… correspondant à l'API. */
export const WS_URL = API_URL.replace(/^http/, 'ws');
