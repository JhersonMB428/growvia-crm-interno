import { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ErrorApi } from '../../api/cliente';
import { empresasApi, textoBloqueo, ubicacion, type Contacto, type EmpresaDetalle } from '../../api/empresas';
import type { GestionRegistrada, ResultadoGestion } from '../../api/gestiones';
import { LlamadaRapida } from '../../componentes/LlamadaRapida';
import { useVisitaFicha } from '../../hooks/useVisitaFicha';
import { contactosCompletos, EditorContactos, limpiarContactos, problemasContactos } from '../../componentes/EditorContactos';
import { Faltantes } from '../../componentes/Faltantes';
import { textoSunat } from '../../utilidades/texto';
import { GestionesEmpresa } from '../../componentes/GestionesEmpresa';
import { negociacionesApi, type Operador } from '../../api/negociaciones';
import { NegociacionesEmpresa } from '../../componentes/NegociacionesEmpresa';
import { SelectorUbigeo } from '../../componentes/SelectorUbigeo';
import { useSesion } from '../../sesion/SesionContext';
import { PersonasEmpresa } from '../../componentes/PersonasEmpresa';
import { objetivoInicial, type Objetivo } from '../../utilidades/personas';

const MOTIVO: Record<string, string> = {
  CREACION: 'Registró la empresa', TOMA: 'Tomó la empresa del repositorio', REASIGNACION: 'Reasignó la empresa',
  LIBERACION: 'Volvió al repositorio: venció su plazo', CARGA: 'Llegó en una base cargada',
  DEVUELTA: 'El asesor la devolvió al repositorio', SIN_RESPUESTA: 'Volvió al repositorio: no contestó en varios intentos',
  RECHAZO: 'Volvió al repositorio: no está interesada',
};
/** Motivos en que la empresa se fue del asesor anterior */
const SALIDAS = ['LIBERACION', 'DEVUELTA', 'SIN_RESPUESTA', 'RECHAZO'];
const fecha = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('es-PE', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

export function FichaEmpresa() {
  const { id = '' } = useParams();
  const { puede } = useSesion();
  const navegar = useNavigate();
  const [aviso, setAviso] = useState((useLocation().state as { aviso?: string } | null)?.aviso ?? '');
  const [e, setE] = useState<EmpresaDetalle | null>(null);
  const [error, setError] = useState('');
  const [editando, setEditando] = useState<Contacto[] | null>(null);
  const [intentoContactos, setIntentoContactos] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [corrigiendo, setCorrigiendo] = useState<{ razonSocial: string; distritoId: string } | null>(null);
  const [reasignando, setReasignando] = useState(false);
  const [preseleccion, setPreseleccion] = useState<{ resultado: ResultadoGestion; n: number } | null>(null);
  const [recargaGestiones, setRecargaGestiones] = useState(0);
  // Con quién y a qué número está llamando la asesora (lo usan los botones rápidos y el formulario de gestiones)
  const [objetivoElegido, setObjetivo] = useState<Objetivo | null>(null);
  const objetivo = objetivoElegido ?? (e ? objetivoInicial(e) : undefined);
  // Estable para que el selector de ubigeo no se re-ejecute en cada render
  const alCambiarDistrito = useCallback((d: string) => setCorrigiendo((c) => (c && c.distritoId !== d ? { ...c, distritoId: d } : c)), []);

  useEffect(() => {
    empresasApi.detalle(id).then(setE).catch((err) => setError(err instanceof ErrorApi ? err.message : 'No se pudo cargar la empresa'));
  }, [id]);

  // Tiempo en la ficha: solo cuenta para el asesor a cargo
  useVisitaFicha(id, !!e?.puedeEditar);

  /** Tras registrar una gestión: si la empresa se liberó, vuelve a la cartera; si no, actualiza el plazo */
  function alRegistrar(g: GestionRegistrada) {
    if (g.liberada && e) {
      navegar('/empresas', {
        state: {
          aviso: g.liberada === 'RECHAZO'
            ? `${e.razonSocial} volvió al repositorio como no interesada. Nadie la llamará por un tiempo.`
            : `${e.razonSocial} no contestó en varios intentos: volvió al repositorio para que la intente otro asesor.`,
        },
      });
      return;
    }
    setE((x) => (x ? { ...x, retencionHasta: g.retencionHasta, ultimaGestionAt: g.fecha, prorrogada: false } : x));
    setRecargaGestiones((n) => n + 1);
    // El número usado pudo cambiar de estado (funciona / no contesta)
    if (g.medio || g.contactoId) empresasApi.detalle(id).then(setE).catch(() => undefined);
    setAviso(g.resultado === 'NO_CONTESTA' ? 'Registrado: no contestó. Vuelve a intentarlo antes de que venza el plazo.' : 'Gestión registrada.');
  }

  function preseleccionar(resultado: ResultadoGestion) {
    setPreseleccion((p) => ({ resultado, n: (p?.n ?? 0) + 1 }));
    document.getElementById('gestiones')?.scrollIntoView({ behavior: 'smooth' });
  }

  async function tomar() {
    setOcupado(true); setError('');
    try { setE(await empresasApi.tomar(id)); setAviso('La empresa ahora está en tu cartera.'); }
    catch (err) { setError(err instanceof ErrorApi ? err.message : 'No se pudo tomar la empresa'); }
    finally { setOcupado(false); }
  }

  async function guardarContactos() {
    if (!editando) return;
    setOcupado(true); setError('');
    try { setE(await empresasApi.guardarContactos(id, limpiarContactos(editando))); setEditando(null); setAviso('Contactos actualizados.'); }
    catch (err) { setError(err instanceof ErrorApi ? err.message : 'No se pudieron guardar los contactos'); }
    finally { setOcupado(false); }
  }

  async function guardarDatos() {
    if (!corrigiendo) return;
    setOcupado(true); setError('');
    try { setE(await empresasApi.corregir(id, { razonSocial: corrigiendo.razonSocial.trim(), distritoId: corrigiendo.distritoId })); setCorrigiendo(null); setAviso('Datos de la empresa corregidos.'); }
    catch (err) { setError(err instanceof ErrorApi ? err.message : 'No se pudieron guardar los datos'); }
    finally { setOcupado(false); }
  }

  if (error && !e) return <div className="alerta" role="alert">{error}</div>;
  if (!e) return <p style={{ color: 'var(--texto-suave)' }}>Cargando…</p>;

  return (
    <>
      <div className="fila-acciones" style={{ padding: '8px 4px 0', alignItems: 'flex-end' }}>
        <div className="encabezado" style={{ padding: 0 }}>
          <button type="button" className="boton-texto" style={{ alignSelf: 'flex-start', minHeight: 0 }} onClick={() => navegar(-1)}>← Volver</button>
          <h1>{e.razonSocial}</h1>
          <p className="numeros">RUC {e.ruc} · {ubicacion(e)}</p>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <span className={`chip ${e.estado === 'VENTA' ? 'chip--lima' : 'chip--gris'}`}>{e.estado === 'VENTA' ? 'Venta' : 'Prospecto'}</span>
          {e.libre && <span className="chip chip--crema">Libre</span>}
          {e.sunatEstado && (
            <span className={`chip ${e.sunatEstado === 'ACTIVO' && (!e.sunatCondicion || e.sunatCondicion === 'HABIDO') ? 'chip--lima' : 'chip--alerta'}`}
              title={`Consultado en SUNAT el ${fecha(e.sunatConsultadoAt ?? null)}`}>SUNAT: {textoSunat(e.sunatEstado, e.sunatCondicion)}</span>
          )}
          {e.libre && e.bloqueadaParaMi && <span className="chip chip--gris" title="Por ahora no se puede tomar">{textoBloqueo(e)}</span>}
          {e.libre && !e.bloqueadaParaMi && puede('EMPRESA_TOMAR') && <button type="button" className="boton" onClick={tomar} disabled={ocupado}>{ocupado ? 'Tomando…' : 'Tomar empresa'}</button>}
          {puede('EMPRESA_REASIGNAR') && !reasignando && (
            <button type="button" className="boton-secundario" onClick={() => setReasignando(true)}>{e.libre ? 'Asignar' : 'Reasignar'}</button>
          )}
          {e.puedeEditar && puede('NEGOCIACION_GESTIONAR') && (
            <button type="button" className="boton"
              onClick={() => document.getElementById('gestiones')?.scrollIntoView({ behavior: 'smooth' })}>Registrar gestión</button>
          )}
        </div>
      </div>

      {aviso && <div className="aviso" role="status">{aviso}</div>}
      {error && <div className="alerta" role="alert">{error}</div>}
      {e.puedeEditar && e.estado === 'PROSPECTO' && puede('NEGOCIACION_GESTIONAR') && (
        <LlamadaRapida empresa={e} onPreseleccion={preseleccionar} onRegistrada={alRegistrar}
          onMantenida={(h) => { setE({ ...e, retencionHasta: h, prorrogada: true }); setAviso('Listo: tienes 24 horas más con esta empresa.'); }}
          onLiberada={() => navegar('/empresas', { state: { aviso: `${e.razonSocial} volvió al repositorio.` } })}
          objetivo={objetivo} onObjetivo={setObjetivo} />
      )}
      {reasignando && (
        <Reasignar e={e} onCancelar={() => setReasignando(false)}
          onHecho={(d) => { setE(d); setReasignando(false); setAviso(`La empresa ahora está a cargo de ${d.asesor}.`); }} />
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 20, alignItems: 'flex-start' }}>
        <section className="panel vidrio" style={{ flex: '2 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 18 }}>
          {e.puedeCorregirDatos && !corrigiendo && (
            <div className="fila-acciones" style={{ justifyContent: 'flex-end', marginBottom: -8 }}>
              <button type="button" className="boton-secundario" onClick={() => setCorrigiendo({ razonSocial: e.razonSocial, distritoId: e.distritoId ?? '' })}>Corregir datos</button>
            </div>
          )}
          {corrigiendo && (
            <div className="bloque">
              <b>Corregir datos de la empresa</b>
              <div className="campo">
                <label htmlFor="razon-corr" className="etiqueta">Razón social</label>
                <input id="razon-corr" className="entrada" maxLength={200} value={corrigiendo.razonSocial}
                  onChange={(ev) => setCorrigiendo({ ...corrigiendo, razonSocial: ev.target.value })} />
              </div>
              <SelectorUbigeo inicial={e.distritoId} onCambio={alCambiarDistrito} />
              <span style={{ fontSize: 13, color: 'var(--texto-tenue)' }}>El RUC no se puede cambiar.</span>
              <div className="fila-acciones" style={{ justifyContent: 'flex-end' }}>
                <button type="button" className="boton-secundario" onClick={() => setCorrigiendo(null)}>Cancelar</button>
                <button type="button" className="boton" disabled={ocupado || corrigiendo.razonSocial.trim().length < 3 || !corrigiendo.distritoId} onClick={guardarDatos}>Guardar datos</button>
              </div>
            </div>
          )}
          <div className="rejilla-3">
            <div className="dato"><span>Asesor a cargo</span><b>{e.asesor ?? 'Nadie (libre)'}</b></div>
            <div className="dato"><span>Equipo</span><b>{e.equipo ?? '—'}</b></div>
            <div className="dato"><span>Origen</span><b>{e.origen === 'BASE' ? 'Base cargada' : 'Prospección propia'}</b></div>
            <div className="dato"><span>Asignada desde</span><b>{fecha(e.asignadoAt)}</b></div>
            <div className="dato"><span>Última gestión</span><b>{fecha(e.ultimaGestionAt)}</b></div>
            <div className="dato"><span>Registrada</span><b>{fecha(e.creadoAt)}</b></div>
          </div>

          <div style={{ height: 1, background: 'var(--linea)' }} />

          {/* El representante legal y el otro contacto se registran con su formulario si aún faltan */}
          {(e.puedeEditar || e.puedeCorregirDatos) && !editando && e.contactos && e.contactos.filter((c) => (c.posicion ?? 1) <= 2).length < 2 && (
            <div className="fila-acciones" style={{ justifyContent: 'flex-start' }}>
              <button type="button" className="boton-secundario"
                onClick={() => setEditando(e.contactos!.filter((c) => (c.posicion ?? 1) <= 2).map((c) => ({ nombre: c.nombre, celular: c.celular ?? '', correo: c.correo ?? '', dni: c.dni ?? '' })))}>
                {e.contactos.some((c) => c.posicion === 1) ? 'Agregar otro contacto (con teléfono)' : 'Registrar representante legal'}
              </button>
            </div>
          )}

          {e.contactos === null && (
            <p style={{ color: 'var(--texto-suave)', lineHeight: 1.5 }}>
              Los contactos e información comercial solo los ven el asesor a cargo, su supervisor, gerencia y back office.
            </p>
          )}
          {e.contactos && !editando && (
            <PersonasEmpresa e={e} editable={e.puedeEditar || !!e.puedeCorregirDatos} onCambio={(d, texto) => { setE(d); setAviso(texto); }} />
          )}
          {editando && (
            <>
              <EditorContactos contactos={editando} onChange={setEditando} mostrarErrores={intentoContactos} telefonoRepOpcional />
              {intentoContactos && <Faltantes items={problemasContactos(editando, true)} />}
              <div className="fila-acciones">
                <button type="button" className="boton-secundario" onClick={() => { setEditando(null); setIntentoContactos(false); }}>Cancelar</button>
                <button type="button" className="boton" disabled={ocupado}
                  onClick={() => { setIntentoContactos(true); if (contactosCompletos(editando, true)) { setIntentoContactos(false); guardarContactos(); } }}>Guardar contactos</button>
              </div>
            </>
          )}

          {e.contratoActual && (
            <OperadorLineas e={e} editable={e.puedeEditar || !!e.puedeCorregirDatos}
              onGuardado={(d) => { setE(d); setAviso('Operador y líneas guardados.'); }} />
          )}
        </section>

        <aside className="panel vidrio" style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h2 className="h2">Historial de asesores</h2>
          {e.historial === null && <p style={{ color: 'var(--texto-suave)' }}>Sin acceso al historial de esta empresa.</p>}
          {e.historial?.length === 0 && <p style={{ color: 'var(--texto-suave)' }}>Sin movimientos todavía.</p>}
          <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {e.historial?.map((h, i) => (
              <li key={i} style={{ display: 'flex', flexDirection: 'column', gap: 2, paddingLeft: 14, borderLeft: '2px solid var(--linea)' }}>
                <b style={{ fontSize: 14 }}>{MOTIVO[h.motivo] ?? h.motivo}</b>
                <span style={{ fontSize: 14 }}>
                  {h.motivo === 'REASIGNACION' ? <>De <b>{h.asesorAnterior ?? 'repositorio'}</b> a <b>{h.asesorNuevo ?? 'repositorio'}</b></>
                    : SALIDAS.includes(h.motivo) ? <>Dejó de estar con <b>{h.asesorAnterior ?? '—'}</b></>
                    : <>A cargo de <b>{h.asesorNuevo ?? 'nadie (repositorio)'}</b></>}
                </span>
                <span style={{ fontSize: 13, color: 'var(--texto-suave)' }}>
                  {h.hechoPor} · {fecha(h.fecha)}
                </span>
              </li>
            ))}
          </ol>
        </aside>
      </div>

      {/* Solo quien ve la información comercial ve sus negociaciones */}
      {e.contactos !== null && <NegociacionesEmpresa empresaId={e.id} puedeAbrir={e.puedeEditar && puede('NEGOCIACION_GESTIONAR')} />}
      {e.contactos !== null && (
        <GestionesEmpresa empresaId={e.id} preseleccion={preseleccion} recarga={recargaGestiones} onRegistrada={alRegistrar}
          personas={e.puedeEditar ? e.contactos ?? [] : undefined} medios={e.medios} objetivo={objetivo} onObjetivo={setObjetivo} />
      )}
    </>
  );
}


/**
 * Operadores con los que la empresa tiene líneas hoy y cuántas con cada uno (estructura de Ann).
 * Puede tener varios: 10 con Claro y 5 con Movistar. El total se suma solo.
 */
function OperadorLineas({ e, editable, onGuardado }: { e: EmpresaDetalle; editable: boolean; onGuardado: (d: EmpresaDetalle) => void }) {
  const c = e.contratoActual!;
  const lista = c.operadores ?? [];
  type Fila = { operadorId: number | ''; lineas: string };
  const [editando, setEditando] = useState(false);
  const [catalogo, setCatalogo] = useState<Operador[]>([]);
  const [filas, setFilas] = useState<Fila[]>([]);
  // Total escrito a mano: solo cuando no se sabe con qué operador está, o no se sabe cuántas tiene con cada uno
  const [total, setTotal] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');

  const conCantidad = filas.some((f) => f.lineas !== '');
  const suma = filas.reduce((t, f) => t + (f.lineas === '' ? 0 : Number(f.lineas)), 0);

  function abrir() {
    setFilas(lista.length ? lista.map((o) => ({ operadorId: o.operadorId, lineas: o.lineas === null ? '' : String(o.lineas) })) : [{ operadorId: '', lineas: '' }]);
    setTotal(c.lineas === null ? '' : String(c.lineas));
    setError(''); setEditando(true);
    if (!catalogo.length) negociacionesApi.catalogos().then((k) => setCatalogo(k.operadores)).catch(() => undefined);
  }

  const cambiar = (i: number, cambio: Partial<Fila>) => setFilas((fs) => fs.map((f, j) => (j === i ? { ...f, ...cambio } : f)));

  async function guardar() {
    const elegidas = filas.filter((f) => f.operadorId !== '');
    const ids = elegidas.map((f) => f.operadorId);
    if (new Set(ids).size !== ids.length) { setError('Elegiste el mismo operador dos veces: deja una sola fila con todas sus líneas.'); return; }
    if (filas.some((f) => f.operadorId === '' && f.lineas !== '')) { setError('Elige el operador de cada fila que tiene líneas.'); return; }
    setOcupado(true); setError('');
    try {
      // La fecha de fin de contrato (si la hubiera) se conserva tal cual
      onGuardado(await empresasApi.guardarContratoActual(
        e.id,
        elegidas.map((f) => ({ operadorId: Number(f.operadorId), lineas: f.lineas === '' ? null : Number(f.lineas) })),
        c.fin,
        conCantidad ? null : total === '' ? null : Number(total),
      ));
      setEditando(false);
    }
    catch (err) { setError(err instanceof ErrorApi ? err.message : 'No se pudo guardar'); }
    finally { setOcupado(false); }
  }

  const disponibles = (actual: number | '') => catalogo.filter((o) => o.id === actual || !filas.some((f) => f.operadorId === o.id));

  return (
    <>
      <div style={{ height: 1, background: 'var(--linea)' }} />
      <div className="fila-acciones">
        <h2 className="h2">Operadores y líneas</h2>
        {editable && !editando && <button type="button" className="boton-secundario" onClick={abrir}>{lista.length || c.lineas !== null ? 'Editar' : 'Registrar'}</button>}
      </div>
      {!editando && (
        lista.length || c.lineas !== null ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {lista.length > 0 ? (
              <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                {lista.map((o) => (
                  <li key={o.operadorId} className="dato" style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
                    <span>{o.operador}</span>
                    <b className="numeros">{o.lineas === null ? 'Líneas sin registrar' : `${o.lineas} ${o.lineas === 1 ? 'línea' : 'líneas'}`}</b>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="dato"><span>Operador</span><b>Sin registrar</b></div>
            )}
            <div className="dato"><span>Total de líneas</span><b>{c.lineas === null ? 'Sin registrar' : c.lineas}</b></div>
          </div>
        ) : (
          <p style={{ margin: 0, color: 'var(--texto-suave)', lineHeight: 1.5 }}>¿Con qué operadores está y cuántas líneas tiene con cada uno? Regístralo para priorizar esta empresa.</p>
        )
      )}
      {editable && <RevisarLineas ruc={e.ruc} onAbierta={() => { if (!editando) abrir(); }} />}
      {editando && (
        <div className="bloque">
          {filas.map((f, i) => (
            <div key={i} className="rejilla-2" style={{ alignItems: 'end' }}>
              <div className="campo">
                <label htmlFor={`op-${i}`} className="etiqueta">Operador {filas.length > 1 ? i + 1 : ''}</label>
                <select id={`op-${i}`} className="entrada" value={f.operadorId} onChange={(ev) => cambiar(i, { operadorId: ev.target.value === '' ? '' : Number(ev.target.value) })}>
                  <option value="">{filas.length > 1 ? 'Elige…' : 'No sé'}</option>
                  {disponibles(f.operadorId).map((o) => <option key={o.id} value={o.id}>{o.nombre}</option>)}
                </select>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'end' }}>
                <div className="campo" style={{ flex: 1 }}>
                  <label htmlFor={`lin-${i}`} className="etiqueta">Líneas con este operador</label>
                  <input id={`lin-${i}`} className="entrada numeros" inputMode="numeric" maxLength={5} value={f.lineas} placeholder="Ej. 10"
                    onChange={(ev) => cambiar(i, { lineas: ev.target.value.replace(/\D/g, '').slice(0, 5) })} />
                </div>
                {filas.length > 1 && (
                  <button type="button" className="boton-secundario" aria-label={`Quitar operador ${i + 1}`} title="Quitar"
                    onClick={() => setFilas((fs) => fs.filter((_, j) => j !== i))}>✕</button>
                )}
              </div>
            </div>
          ))}
          {filas.length < 10 && (catalogo.length === 0 || filas.length < catalogo.length) && (
            <div>
              <button type="button" className="boton-secundario" onClick={() => setFilas((fs) => [...fs, { operadorId: '', lineas: '' }])}>+ Agregar otro operador</button>
            </div>
          )}
          {conCantidad ? (
            <div className="dato"><span>Total de líneas</span><b className="numeros">{suma}</b></div>
          ) : (
            <div className="campo">
              <label htmlFor="lineas-total" className="etiqueta">Total de líneas (si no sabes cuántas tiene con cada operador)</label>
              <input id="lineas-total" className="entrada numeros" inputMode="numeric" maxLength={5} value={total} placeholder="Ej. 25"
                onChange={(ev) => setTotal(ev.target.value.replace(/\D/g, '').slice(0, 5))} />
            </div>
          )}
          {error && <div className="alerta" role="alert">{error}</div>}
          <div className="fila-acciones" style={{ justifyContent: 'flex-end' }}>
            <button type="button" className="boton-secundario" onClick={() => setEditando(false)}>Cancelar</button>
            <button type="button" className="boton" disabled={ocupado} onClick={guardar}>{ocupado ? 'Guardando…' : 'Guardar'}</button>
          </div>
        </div>
      )}
    </>
  );
}

/** Gerencia y admin: pasar la empresa (y su negociación abierta) a otro asesor */
function Reasignar({ e, onCancelar, onHecho }: { e: EmpresaDetalle; onCancelar: () => void; onHecho: (d: EmpresaDetalle) => void }) {
  const [asesores, setAsesores] = useState<{ id: string; nombre: string; equipo: string | null }[] | null>(null);
  const [destino, setDestino] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    empresasApi.asesores().then((l) => setAsesores(l.filter((a) => a.id !== e.asesorId)))
      .catch((err) => setError(err instanceof ErrorApi ? err.message : 'No se pudo cargar la lista de asesores'));
  }, [e.asesorId]);

  async function confirmar() {
    setOcupado(true); setError('');
    try { onHecho(await empresasApi.reasignar(e.id, destino)); }
    catch (err) { setError(err instanceof ErrorApi ? err.message : 'No se pudo reasignar'); setOcupado(false); }
  }

  return (
    <section className="panel vidrio" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <h2 className="h2">{e.libre ? 'Asignar la empresa' : 'Reasignar la empresa'}</h2>
      <p style={{ margin: 0, color: 'var(--texto-suave)', lineHeight: 1.5 }}>
        {e.libre ? 'La empresa está libre en el repositorio.' : `Hoy la tiene ${e.asesor}.`} Si tiene una negociación abierta, pasa con la empresa al nuevo asesor.
      </p>
      <div className="campo" style={{ maxWidth: 420 }}>
        <label htmlFor="reasignar-a" className="etiqueta">Nuevo asesor</label>
        <select id="reasignar-a" className="entrada" value={destino} onChange={(ev) => setDestino(ev.target.value)} disabled={!asesores}>
          <option value="">{asesores ? 'Elige el asesor' : 'Cargando…'}</option>
          {asesores?.map((a) => <option key={a.id} value={a.id}>{a.nombre}{a.equipo ? ` · ${a.equipo}` : ''}</option>)}
        </select>
      </div>
      {error && <div className="alerta" role="alert">{error}</div>}
      <div className="fila-acciones" style={{ justifyContent: 'flex-end' }}>
        <button type="button" className="boton-secundario" onClick={onCancelar}>Cancelar</button>
        <button type="button" className="boton" disabled={!destino || ocupado} onClick={confirmar}>{ocupado ? 'Guardando…' : 'Confirmar'}</button>
      </div>
    </section>
  );
}

const URL_OSIPTEL = 'https://checatuslineas.osiptel.gob.pe/';

/**
 * Consulta oficial de OSIPTEL en una ventana pequeña al costado del CRM, con el RUC ya copiado.
 * La página de OSIPTEL no se puede mostrar dentro del CRM ni recibir el RUC escrito: se pega con Ctrl+V.
 */
function RevisarLineas({ ruc, onAbierta }: { ruc: string; onAbierta: () => void }) {
  const [estado, setEstado] = useState<'' | 'abierta' | 'bloqueada'>('');

  function abrir() {
    navigator.clipboard?.writeText(ruc).catch(() => undefined);
    const ancho = 520;
    const alto = Math.min(820, window.screen.availHeight - 80);
    const izquierda = Math.max(0, window.screenX + window.outerWidth - ancho - 24);
    const v = window.open('about:blank', 'osiptel-lineas', `popup=yes,width=${ancho},height=${alto},left=${izquierda},top=${window.screenY + 60}`);
    if (!v) { setEstado('bloqueada'); return; }
    // La página de OSIPTEL no puede tocar la pestaña del CRM
    v.opener = null;
    v.location.href = URL_OSIPTEL;
    v.focus();
    setEstado('abierta');
    onAbierta();
  }

  return (
    <div className="revisar-lineas">
      <span>
        {estado === 'abierta' ? (
          <><b>RUC {ruc} copiado.</b> En la ventana de OSIPTEL elige <b>RUC</b>, pega con <kbd>Ctrl</kbd>+<kbd>V</kbd> y consulta. Luego anota aquí lo que encontraste.</>
        ) : estado === 'bloqueada' ? (
          <><b>El navegador bloqueó la ventana.</b> Permite las ventanas emergentes para este sitio o ábrela en otra pestaña. El RUC {ruc} ya está copiado.</>
        ) : (
          <><b>¿Quieres confirmar las líneas?</b> Consulta las líneas asociadas al RUC en OSIPTEL, en una ventana al costado.</>
        )}
      </span>
      <span className="revisar-lineas__acciones">
        <button type="button" className="boton" onClick={abrir}>{estado === 'abierta' ? 'Volver a abrir' : 'Revisar en OSIPTEL'}</button>
        {estado === 'bloqueada' && <a className="boton-secundario" href={URL_OSIPTEL} target="_blank" rel="noopener noreferrer">Abrir en otra pestaña ↗</a>}
      </span>
    </div>
  );
}
