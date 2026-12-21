/* 체스 — POST /api/chess. 규칙은 전부 netlify/lib/chess-core.mjs 에 있다. */
import { netlifyHandler } from '../lib/blob-handler.mjs';
import { handle } from '../lib/chess-core.mjs';

export default netlifyHandler('couple-chess', handle);
export const config = { path: '/api/chess' };
