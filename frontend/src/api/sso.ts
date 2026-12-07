import { api } from './cliente';
import type { RespuestaLogin } from '../sesion/tipos';

/** Marca de que la sesión vino de Growvia (Authentik): al salir también se cierra allá */
export const CLAVE_SSO = 'gv-sso';

export interface EstadoSso { activo: boolean; nombre: string; conClave: boolean }

export const ssoApi = {
  estado: () => api<EstadoSso>('/auth/sso'),
  canjear: (ticket: string) => api<RespuestaLogin & { sso: true }>('/auth/sso/canjear', { metodo: 'POST', cuerpo: { ticket } }),
  /** Navegación completa (no fetch): Authentik muestra su propia pantalla */
  entrar: () => window.location.assign('/api/auth/sso/inicio'),
  salir: () => window.location.assign('/api/auth/sso/salir'),
};

/** Lee el fragmento (#...) que deja el regreso desde Growvia */
export const leerFragmento = () => new URLSearchParams(window.location.hash.replace(/^#/, ''));

/** Lo borra de la barra de direcciones (el ticket no debe quedar a la vista ni en el historial) */
export function limpiarFragmento() {
  if (window.location.hash) window.history.replaceState(null, '', window.location.pathname + window.location.search);
}
