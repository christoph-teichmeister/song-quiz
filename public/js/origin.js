// Address for QR codes and shared links: pages opened on the old domain hand out the new one.
export const ORIGIN = location.hostname === 'songs.teichmeister.lu' ? 'https://quiz.teichmeister.lu' : location.origin;
export const HOST = new URL(ORIGIN).host;
