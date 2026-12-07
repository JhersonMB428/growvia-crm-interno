import { ForbiddenException, Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { createRemoteJWKSet, decodeProtectedHeader, jwtVerify, type JWTPayload } from 'jose';
import { BaseClient, generators, Issuer } from 'openid-client';
import { DataSource } from 'typeorm';
import { BitacoraService } from '../bitacora/bitacora.service';
import { AuthService } from './auth.service';

const ES_CELULAR = /Android|iPhone|iPad|iPod|Mobile|Windows Phone/i;
const EVENTO_LOGOUT = 'http://schemas.openid.net/event/backchannel-logout';

/** Lo que se guarda en la cookie mientras el usuario está en Authentik (firmado, 10 minutos) */
interface Inicio { tipo: 'sso-inicio'; state: string; nonce: string; verificador: string }

/** Resultado de volver de Authentik: a dónde mandar al navegador */
export type Destino = { ticket: string; idToken?: string } | { error: string } | { movil: { permiso: string; pendienteDesde: string | null } };

/**
 * Ingreso con el proveedor de identidad de Growvia (Authentik) por OpenID Connect.
 * - Authentik decide quién entra (MFA y grupos); el rol y el equipo siguen saliendo del CRM.
 * - El usuario debe existir y estar activo en el CRM: se busca por su identificador en Authentik o por correo.
 * - Con LOGIN_CON_CLAVE=no, el ingreso con contraseña queda solo para CORREOS_EMERGENCIA.
 */
@Injectable()
export class SsoService {
  private readonly log = new Logger('SSO');
  private cliente: Promise<BaseClient> | null = null;
  /** Tickets ya canjeados (cada uno sirve una sola vez; vencen en 60 s) */
  private readonly usados = new Map<string, number>();

  constructor(
    private readonly config: ConfigService,
    private readonly jwt: JwtService,
    private readonly db: DataSource,
    private readonly auth: AuthService,
    private readonly bitacora: BitacoraService,
  ) {}

  // ───────── Configuración ─────────
  get activo() {
    return !!(this.config.get('OIDC_ISSUER') && this.config.get('OIDC_CLIENT_ID') && this.config.get('OIDC_CLIENT_SECRET'));
  }

  get frontend() {
    return (this.config.get<string>('FRONTEND_URL') ?? 'http://localhost:5173').replace(/\/$/, '');
  }

  get redirectUri() {
    return this.config.get<string>('OIDC_REDIRECT_URI') || `${this.frontend}/api/auth/sso/callback`;
  }

  estado() {
    return {
      activo: this.activo,
      nombre: this.config.get<string>('OIDC_NOMBRE') || 'Growvia',
      conClave: this.auth.loginConClave(),
    };
  }

  /** Descubre Authentik una vez (si falla, se vuelve a intentar en el siguiente ingreso) */
  private obtenerCliente(): Promise<BaseClient> {
    if (!this.activo) throw new ForbiddenException('El ingreso con Growvia no está configurado');
    if (!this.cliente) {
      this.cliente = Issuer.discover(this.config.get<string>('OIDC_ISSUER')!)
        .then((emisor) => {
          const algs = (emisor.metadata.id_token_signing_alg_values_supported as string[] | undefined) ?? ['RS256'];
          return new emisor.Client({
            client_id: this.config.get<string>('OIDC_CLIENT_ID')!,
            client_secret: this.config.get<string>('OIDC_CLIENT_SECRET')!,
            redirect_uris: [this.redirectUri],
            response_types: ['code'],
            id_token_signed_response_alg: algs[0],
          });
        })
        .catch((e) => {
          this.cliente = null;
          this.log.error(`No se pudo leer la configuración de ${this.config.get('OIDC_ISSUER')}: ${e.message}`);
          throw new ForbiddenException('No pudimos conectar con el ingreso de Growvia. Intenta en unos minutos.');
        });
    }
    return this.cliente;
  }

  // ───────── 1. Ir a Authentik ─────────
  async inicio() {
    const cliente = await this.obtenerCliente();
    const datos: Inicio = { tipo: 'sso-inicio', state: generators.state(), nonce: generators.nonce(), verificador: generators.codeVerifier() };
    const url = cliente.authorizationUrl({
      scope: 'openid email profile',
      state: datos.state,
      nonce: datos.nonce,
      code_challenge: generators.codeChallenge(datos.verificador),
      code_challenge_method: 'S256',
    });
    const cookie = await this.jwt.signAsync(datos, { expiresIn: 10 * 60 });
    return { url, cookie };
  }

  // ───────── 2. Volver de Authentik ─────────
  async callback(query: Record<string, string>, cookie: string | undefined, userAgent: string, ip: string): Promise<Destino> {
    if (query.error) {
      // Por ejemplo: la persona no está en un grupo con acceso al CRM, o canceló
      await this.fallo(ip, null, query.error_description || query.error);
      return { error: query.error === 'access_denied' ? 'Tu usuario de Growvia no tiene acceso al CRM. Pídelo a TI.' : 'No se pudo completar el ingreso con Growvia.' };
    }
    let inicio: Inicio;
    try {
      inicio = await this.jwt.verifyAsync<Inicio>(cookie ?? '');
      if (inicio.tipo !== 'sso-inicio') throw new Error();
    } catch {
      return { error: 'El ingreso tardó demasiado o se abrió en otra pestaña. Vuelve a intentarlo.' };
    }

    const cliente = await this.obtenerCliente();
    let sub: string;
    let email: string | undefined;
    let idToken: string | undefined;
    try {
      const tokens = await cliente.callback(this.redirectUri, query, { state: inicio.state, nonce: inicio.nonce, code_verifier: inicio.verificador });
      idToken = tokens.id_token;
      const claims = tokens.claims();
      sub = claims.sub;
      email = typeof claims.email === 'string' ? claims.email : undefined;
      if (!email && tokens.access_token) {
        const info = await cliente.userinfo(tokens.access_token);
        email = typeof info.email === 'string' ? info.email : undefined;
      }
    } catch (e) {
      this.log.warn(`Respuesta de Authentik no válida: ${(e as Error).message}`);
      await this.fallo(ip, null, 'respuesta no válida');
      return { error: 'No se pudo completar el ingreso con Growvia. Vuelve a intentarlo.' };
    }

    const usuario = await this.buscarUsuario(sub, email);
    if ('error' in usuario) {
      await this.fallo(ip, email ?? null, usuario.motivo);
      return { error: usuario.error };
    }

    // Desde el celular solo entra quien tiene un acceso aprobado y vigente (igual que con contraseña)
    if (ES_CELULAR.test(userAgent)) {
      try {
        await this.auth.exigirAccesoMovil(usuario.id);
      } catch (e) {
        const r = (e as ForbiddenException).getResponse() as { permiso: string; pendienteDesde: Date | null };
        await this.bitacora.registrar(null, 'LOGIN_BLOQUEADO', { ip, email: usuario.email, detalle: { email: usuario.email, sso: true } });
        return { movil: { permiso: r.permiso, pendienteDesde: r.pendienteDesde ? new Date(r.pendienteDesde).toISOString() : null } };
      }
    }

    const ticket = await this.jwt.signAsync({ sub: usuario.id, tipo: 'sso-ticket' }, { expiresIn: 60, jwtid: generators.random(16) });
    return { ticket, idToken };
  }

  /** El usuario debe existir en el CRM. La primera vez se vincula por correo; después, por su identificador de Authentik. */
  private async buscarUsuario(sub: string, email: string | undefined): Promise<{ id: string; email: string } | { error: string; motivo: string }> {
    const [porSub] = await this.db.query(`SELECT id, email, activo FROM usuarios WHERE sso_sub = $1`, [sub]);
    let u = porSub as { id: string; email: string; activo: boolean; sso_sub?: string | null } | undefined;
    if (!u) {
      if (!email) return { error: 'Growvia no envió tu correo. Pide a TI que revise el acceso al CRM.', motivo: 'sin correo' };
      const [porCorreo] = await this.db.query(`SELECT id, email, activo, sso_sub FROM usuarios WHERE lower(email) = lower($1)`, [email]);
      u = porCorreo;
      if (!u) return { error: `No hay un usuario del CRM con el correo ${email}. Pide a administración que lo cree.`, motivo: 'sin usuario en el CRM' };
      if (u.sso_sub && u.sso_sub !== sub) {
        return { error: 'Tu usuario del CRM ya está vinculado a otra cuenta de Growvia. Habla con TI.', motivo: 'vinculado a otra identidad' };
      }
      await this.db.query(`UPDATE usuarios SET sso_sub = $2 WHERE id = $1`, [u.id, sub]);
    }
    if (!u.activo) return { error: 'Tu usuario del CRM está desactivado. Habla con tu supervisor.', motivo: 'usuario desactivado' };
    return { id: u.id, email: u.email };
  }

  private fallo(ip: string, email: string | null, motivo: string) {
    return this.bitacora.registrar(null, 'LOGIN_FALLIDO', { ip, email: email ?? undefined, detalle: { email, sso: true, motivo: motivo.slice(0, 120) } }).catch(() => undefined);
  }

  // ───────── 3. Canjear el ticket por la sesión del CRM ─────────
  async canjear(ticket: string) {
    let p: { sub: string; tipo: string; jti?: string; exp: number };
    try {
      p = await this.jwt.verifyAsync(ticket);
      if (p.tipo !== 'sso-ticket' || !p.jti) throw new Error();
    } catch {
      throw new UnauthorizedException('El ingreso venció. Vuelve a pulsar “Entrar con Growvia”.');
    }
    const ahora = Date.now();
    for (const [k, vence] of this.usados) if (vence < ahora) this.usados.delete(k);
    if (this.usados.has(p.jti)) throw new UnauthorizedException('Este ingreso ya se usó. Vuelve a pulsar “Entrar con Growvia”.');
    this.usados.set(p.jti, p.exp * 1000);
    // Con Authentik ya se pidió MFA: no se envía el código del correo
    const sesion = await this.auth.emitirSesion(p.sub);
    return { ...sesion, sso: true };
  }

  // ───────── 4. Cerrar sesión también en Authentik ─────────
  /**
   * Authentik exige el id_token del ingreso (id_token_hint) para volver al CRM después de cerrar sesión.
   * Sin él (por ejemplo, si ya venció la cookie) se cierra igual, pero Authentik muestra su propia pantalla.
   */
  async urlSalida(idToken?: string) {
    const destino = `${this.frontend}/login`;
    if (!this.activo) return destino;
    try {
      const cliente = await this.obtenerCliente();
      if (!cliente.issuer.metadata.end_session_endpoint) return destino;
      const params: Record<string, string> = { client_id: cliente.metadata.client_id };
      if (idToken) {
        params.id_token_hint = idToken;
        params.post_logout_redirect_uri = destino;
      }
      return cliente.endSessionUrl(params as never);
    } catch {
      return destino;
    }
  }

  // ───────── 5. Authentik avisa que cerró la sesión (baja, sesión borrada por TI) ─────────
  async backchannel(logoutToken: string | undefined, ip: string) {
    if (!logoutToken) throw new UnauthorizedException('Falta logout_token');
    const cliente = await this.obtenerCliente();
    const emisor = cliente.issuer.metadata;
    let p: JWTPayload & { events?: Record<string, unknown>; nonce?: string };
    try {
      const opciones = { issuer: emisor.issuer, audience: cliente.metadata.client_id };
      const alg = decodeProtectedHeader(logoutToken).alg ?? '';
      if (!alg.startsWith('HS') && emisor.jwks_uri) {
        p = (await jwtVerify(logoutToken, createRemoteJWKSet(new URL(emisor.jwks_uri)), opciones)).payload;
      } else {
        // Proveedor sin llave de firma: Authentik firma con el client secret (HS256)
        p = (await jwtVerify(logoutToken, new TextEncoder().encode(cliente.metadata.client_secret!), opciones)).payload;
      }
      if (!p.events || !(EVENTO_LOGOUT in p.events) || p.nonce !== undefined || !p.sub) throw new Error('logout token incompleto');
    } catch (e) {
      this.log.warn(`Logout token rechazado: ${(e as Error).message}`);
      throw new UnauthorizedException('logout_token no válido');
    }
    // Se invalidan todas las sesiones del CRM emitidas antes de este momento
    // En PostgreSQL, un UPDATE ... RETURNING devuelve [filas, cantidad]
    const r = await this.db.query(`UPDATE usuarios SET credenciales_at = now() WHERE sso_sub = $1 RETURNING id`, [p.sub]);
    const filas: { id: string }[] = Array.isArray(r[0]) ? r[0] : r;
    for (const f of filas) await this.bitacora.registrar(f.id, 'SESION_CERRADA_SSO', { ip }).catch(() => undefined);
    return { ok: true };
  }
}
