#!/usr/bin/env python3
"""
Crea en Authentik a los usuarios del CRM, a partir de un CSV.

Uso (Cloud Shell):
  read -s AK_TOKEN && export AK_TOKEN      # token API de Authentik (no se muestra)
  python3 crear_usuarios.py usuarios.csv            # simulación: no crea nada
  python3 crear_usuarios.py usuarios.csv --crear    # crea los usuarios
  unset AK_TOKEN

usuarios.csv (con encabezado): correo,nombre,grupo
  - correo: el MISMO que tiene la persona en el CRM
  - grupo: Comercial, Supervisor, Gerencia o Soporte TI

A cada usuario nuevo se le pone una contraseña inicial aleatoria, que debe cambiar en su primer ingreso
(atributo reset_password). Quedan en claves_iniciales.csv
(solo lectura para ti) para entregarlas en persona; bórralo después: rm claves_iniciales.csv
Si el correo ya existe en Authentik, no se toca. Solo usa la librería estándar de Python.
"""
import csv, json, os, secrets, string, sys, urllib.error, urllib.parse, urllib.request

BASE = os.environ.get('AK_URL', 'https://auth.growvia.global').rstrip('/') + '/api/v3'
TOKEN = os.environ.get('AK_TOKEN', '')
GRUPOS_VALIDOS = {'Comercial', 'Supervisor', 'Gerencia', 'Soporte TI'}


def api(metodo, ruta, cuerpo=None):
    datos = json.dumps(cuerpo).encode() if cuerpo is not None else None
    req = urllib.request.Request(BASE + ruta, data=datos, method=metodo, headers={
        'Authorization': f'Bearer {TOKEN}', 'Content-Type': 'application/json', 'Accept': 'application/json'})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            texto = r.read().decode()
            return json.loads(texto) if texto else {}
    except urllib.error.HTTPError as e:
        raise SystemExit(f'Error {e.code} en {metodo} {ruta}: {e.read().decode()[:300]}')


def clave():
    letras = string.ascii_letters + string.digits
    base = ''.join(secrets.choice(letras) for _ in range(14))
    return base[:7] + '-' + base[7:]  # 15 caracteres, fácil de dictar


def main():
    if len(sys.argv) < 2:
        raise SystemExit(__doc__)
    crear = '--crear' in sys.argv
    if not TOKEN:
        raise SystemExit('Falta AK_TOKEN: read -s AK_TOKEN && export AK_TOKEN')

    with open(sys.argv[1], newline='', encoding='utf-8-sig') as f:
        filas = [{k.strip().lower(): (v or '').strip() for k, v in r.items()} for r in csv.DictReader(f)]

    grupos = {g['name']: g['pk'] for g in api('GET', '/core/groups/?page_size=100')['results']}
    faltan = GRUPOS_VALIDOS - set(grupos)
    if faltan:
        raise SystemExit(f'Faltan grupos en Authentik: {", ".join(sorted(faltan))}')

    nuevos, errores = [], 0
    for n, r in enumerate(filas, start=2):
        correo, nombre, grupo = r.get('correo', '').lower(), r.get('nombre', ''), r.get('grupo', '')
        if not correo or '@' not in correo or not nombre or grupo not in GRUPOS_VALIDOS:
            print(f'  línea {n}: revisa correo, nombre o grupo ({grupo or "vacío"})'); errores += 1; continue
        existe = api('GET', '/core/users/?' + urllib.parse.urlencode({'email': correo}))['results']
        if existe:
            print(f'= {correo}: ya existe en Authentik, no se cambia'); continue
        print(f'+ {correo} ({nombre}) → {grupo}' + ('' if crear else '   [simulación]'))
        if not crear:
            continue
        u = api('POST', '/core/users/', {
            'username': correo, 'name': nombre, 'email': correo, 'is_active': True,
            'type': 'internal', 'groups': [grupos[grupo]], 'path': 'users',
            # Authentik le pedirá cambiar la contraseña en su primer ingreso (ver README, "Cambio de contraseña")
            'attributes': {'reset_password': True}})
        c = clave()
        api('POST', f'/core/users/{u["pk"]}/set_password/', {'password': c})
        nuevos.append((correo, nombre, c))

    if nuevos:
        with open('claves_iniciales.csv', 'w', newline='') as f:
            os.chmod('claves_iniciales.csv', 0o600)
            w = csv.writer(f); w.writerow(['correo', 'nombre', 'clave_inicial']); w.writerows(nuevos)
        print(f'\n{len(nuevos)} creados. Contraseñas iniciales en claves_iniciales.csv (entrégalas en persona y bórralo).')
    elif not crear:
        print('\nSimulación terminada. Si todo está bien, repite con --crear')
    if errores:
        print(f'{errores} filas con errores: corrígelas y vuelve a ejecutar (los ya creados no se duplican).')


if __name__ == '__main__':
    main()
