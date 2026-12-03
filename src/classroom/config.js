/**
 * The Classroom address: the base of a class service's student API (its
 * `client/v1`), set when the site is built and never at run time, so no link
 * or setting can send a student's work anywhere else. The open build has none:
 * it shows no Join and makes no request but to its own site. A build for a
 * class service sets it:
 *
 *   VITE_CLASSROOM_URL=https://classroom.example.org/client/v1 npm run build
 */
export const CLASSROOM_URL = String(import.meta.env?.VITE_CLASSROOM_URL || '').replace(/\/+$/, '')
