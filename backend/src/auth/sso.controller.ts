import { Body, Controller, Get, Headers, HttpCode, Ip, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { enProduccion } from '../produccion';
import { Publico } from './decorators/publico.decorator';
import { SsoService } from './sso.service';

const COOKIE = 'gv_sso';
/** id_token del ingreso: solo lo lee el servidor al cerrar sesión (Authentik lo exige para volver al CRM) */
const COOKIE_IDT = 'gv_sso_idt';
const RUTA_COOKIE = '/api/auth/sso';

function leerCookie(req: Request, nombre: string) {
  for (const parte of (req.headers.cookie ?? '').split(';')) {
    const [k, ...v] = parte.trim().split('=');
    if (k === nombre) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

/** Ingreso con Growvia (Authentik) por OpenID Connect */
@Controller('auth/sso')
export class SsoController {
  constructor(private readonly sso: SsoService) {}

  /** La pantalla de ingreso pregunta si mostrar el botón y el formulario de contraseña */
  @Publico()
  @Get()
  estado() {
    return this.sso.estado();
  }

  /** El botón "Entrar con Growvia" lleva aquí: se va a Authentik */
  @Publico()
  @Get('inicio')
  async inicio(@Res() res: Response) {
    try {
      const { url, cookie } = await this.sso.inicio();
      res.cookie(COOKIE, cookie, { httpOnly: true, secure: enProduccion(), sameSite: 'lax', path: RUTA_COOKIE, maxAge: 10 * 60_000 });
      res.redirect(302, url);
    } catch (e) {
      res.redirect(302, `${this.sso.frontend}/login#sso-error=${encodeURIComponent((e as Error).message)}`);
    }
  }

  /** Authentik devuelve al usuario aquí con el código */
  @Publico()
  @Get('callback')
  async callback(@Query() query: Record<string, string>, @Req() req: Request, @Res() res: Response,
    @Headers('user-agent') ua = '', @Ip() ip: string) {
    let destino: string;
    try {
      const r = await this.sso.callback(query, leerCookie(req, COOKIE), ua, ip);
      if ('ticket' in r) {
        destino = `/sso#ticket=${encodeURIComponent(r.ticket)}`;
        if (r.idToken) res.cookie(COOKIE_IDT, r.idToken, { httpOnly: true, secure: enProduccion(), sameSite: 'lax', path: RUTA_COOKIE, maxAge: 24 * 3_600_000 });
      }
      else if ('movil' in r) destino = `/login#movil=${encodeURIComponent(r.movil.permiso)}${r.movil.pendienteDesde ? `&pendiente=${encodeURIComponent(r.movil.pendienteDesde)}` : ''}`;
      else destino = `/login#sso-error=${encodeURIComponent(r.error)}`;
    } catch (e) {
      destino = `/login#sso-error=${encodeURIComponent((e as Error).message || 'No se pudo completar el ingreso con Growvia.')}`;
    }
    res.clearCookie(COOKIE, { path: RUTA_COOKIE });
    // El ticket va en el fragmento (#): el navegador no lo envía a ningún servidor ni queda en los registros
    res.redirect(302, `${this.sso.frontend}${destino}`);
  }

  /** La pantalla /sso cambia el ticket (vale 60 s y una sola vez) por la sesión del CRM */
  @Publico()
  @Post('canjear')
  @HttpCode(200)
  canjear(@Body('ticket') ticket: string) {
    return this.sso.canjear(String(ticket ?? ''));
  }

  /** Cerrar sesión: también se cierra en Authentik y se vuelve al login */
  @Publico()
  @Get('salir')
  async salir(@Req() req: Request, @Res() res: Response) {
    const idToken = leerCookie(req, COOKIE_IDT);
    res.clearCookie(COOKIE_IDT, { path: RUTA_COOKIE });
    res.redirect(302, await this.sso.urlSalida(idToken));
  }

  /** Authentik avisa (servidor a servidor) que la sesión terminó: se cortan las sesiones del CRM de esa persona */
  @Publico()
  @Post('backchannel')
  @HttpCode(200)
  backchannel(@Body('logout_token') token: string, @Ip() ip: string) {
    return this.sso.backchannel(token, ip);
  }
}
