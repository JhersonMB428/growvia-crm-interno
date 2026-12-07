import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ErrorApi } from '../api/cliente';
import { CLAVE_SSO, leerFragmento, limpiarFragmento, ssoApi } from '../api/sso';
import { PantallaAcceso } from '../componentes/PantallaAcceso';
import { useSesion } from '../sesion/SesionContext';

/** Regreso desde Growvia (Authentik): cambia el ticket por la sesión del CRM */
export function Sso() {
  const { iniciar } = useSesion();
  const navegar = useNavigate();
  const [ticket] = useState(() => leerFragmento().get('ticket'));
  const [error, setError] = useState(ticket ? '' : 'No llegó el ingreso de Growvia. Vuelve a intentarlo.');
  const hecho = useRef(false);

  useEffect(() => {
    limpiarFragmento();
    if (hecho.current || !ticket) return; // React en desarrollo monta dos veces: el ticket sirve una sola vez
    hecho.current = true;
    ssoApi.canjear(ticket)
      .then((r) => {
        if (r.requiereCodigo) throw new ErrorApi(400, 'Respuesta inesperada del servidor');
        sessionStorage.setItem(CLAVE_SSO, '1');
        iniciar(r.token, r.usuario);
        navegar('/', { replace: true });
      })
      .catch((e) => setError(e instanceof ErrorApi ? e.message : 'No se pudo completar el ingreso'));
  }, [ticket, iniciar, navegar]);

  return (
    <PantallaAcceso>
      <section aria-labelledby="titulo-sso" className="tarjeta-acceso vidrio">
        <div>
          <h2 id="titulo-sso">{error ? 'No pudimos ingresar' : 'Ingresando…'}</h2>
          <p className="subtitulo">{error || 'Un momento, estamos abriendo tu sesión.'}</p>
        </div>
        {error && <Link to="/login" className="boton" style={{ textAlign: 'center' }}>Volver al inicio de sesión</Link>}
      </section>
    </PantallaAcceso>
  );
}
