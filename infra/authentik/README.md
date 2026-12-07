# Authentik para el ingreso con Growvia

Servidor aparte del CRM (Ubuntu 24.04, Docker Compose, Caddy con HTTPS) en `auth.growvia.global`.

## 1. Crear la VM (Azure Cloud Shell, Bash)

```bash
az account set --subscription 3c583f4d-e7f0-47d5-82c6-ff6d6e1dc2ae
rm -rf ~/crm && gh repo clone JhersonMB428/growvia-crm-interno ~/crm && cd ~/crm/infra/authentik

az group create -n growvia-auth-rg -l eastus
az vm create -g growvia-auth-rg -n growvia-auth --image Ubuntu2404 --size Standard_B2s \
  --admin-username growvia --generate-ssh-keys --public-ip-sku Standard \
  --os-disk-size-gb 32 --custom-data cloud-init.yaml
az vm open-port -g growvia-auth-rg -n growvia-auth --port 80,443 --priority 1010

# Sin SSH abierto: se administra con az vm run-command
az network nsg rule delete -g growvia-auth-rg --nsg-name growvia-authNSG -n default-allow-ssh

az vm show -d -g growvia-auth-rg -n growvia-auth --query publicIps -o tsv   # IP pública
```

No se deja SSH abierto: los comandos en la VM se ejecutan con `az vm run-command` desde Cloud Shell.

Si la VM se creó sin la configuración (por ejemplo, `/opt/authentik` no existe), instálala o repárala con:

```bash
az vm run-command invoke -g growvia-auth-rg -n growvia-auth --command-id RunShellScript --scripts @instalar.sh
```

`cloud-init.yaml` e `instalar.sh` deben tener solo caracteres ASCII (sin tildes): Azure rechaza el custom data con otros caracteres.

## 2. DNS (cPanel de growvia.global → Zone Editor)

Registro **A**: `auth` → IP pública de la VM. Caddy pide el certificado solo cuando el DNS ya apunta.

## 3. Primer ingreso

1. Espera unos 5 minutos y abre `https://auth.growvia.global/if/flow/initial-setup/` (con la `/` final).
2. Crea el administrador (`akadmin`) y luego un segundo administrador con cuenta propia.

Si algo no levanta:

```bash
az vm run-command invoke -g growvia-auth-rg -n growvia-auth --command-id RunShellScript \
  --scripts "cd /opt/authentik && docker compose ps; journalctl -u caddy -n 30 --no-pager"
```

## 4. Correo saliente

En la VM (con `az vm run-command`), agrega a `/opt/authentik/.env` las variables `AUTHENTIK_EMAIL__*` (host, puerto, usuario, contraseña y remitente) y ejecuta `sudo docker compose up -d`.

## 5. Configuración para el CRM (panel de Authentik)

1. **Directory → Groups:** Comercial, Supervisor, Gerencia y Soporte TI.
2. **Directory → Users:** cada persona con **el mismo correo que tiene en el CRM**, en su grupo.
3. **Flows and Stages → Stages → `default-authentication-mfa-validation`:**
   - Device classes: TOTP (y WebAuthn para administradores).
   - Not configured action: *Force the user to configure an authenticator*.
   - Last validation threshold opcional, por ejemplo `hours=10`.
4. **Applications → Create with Provider:** nombre "CRM Growvia", slug `crm-growvia`, OAuth2/OpenID.
   - Client type: Confidential.
   - Redirect URI (strict): `https://crm.growvia.global/api/auth/sso/callback`.
   - Signing key: *authentik Self-signed Certificate*.
   - Logout URI: `https://crm.growvia.global/api/auth/sso/backchannel`, método Back-channel.
   - Bindings: los 4 grupos.
5. **Flows → `default-provider-invalidation-flow` → Stage Bindings:** agrega `default-invalidation-logout`. Así, cerrar sesión en el CRM también cierra Authentik.
6. Copia el Client ID y el Client Secret para el paso 6.

## 6. Conectar el CRM (Container App)

```bash
read -s OIDC_SECRET   # pega el Client Secret
az containerapp secret set -g growvia-crm-rg -n growvia-crm --secrets oidc-secret="$OIDC_SECRET"
unset OIDC_SECRET
az containerapp update -g growvia-crm-rg -n growvia-crm --set-env-vars \
  OIDC_ISSUER=https://auth.growvia.global/application/o/crm-growvia/ \
  OIDC_CLIENT_ID=<client-id> OIDC_CLIENT_SECRET=secretref:oidc-secret \
  LOGIN_CON_CLAVE=no CORREOS_EMERGENCIA=<correo de gerencia>
```

Con `LOGIN_CON_CLAVE=no` el login muestra solo **Entrar con Growvia**. Los responsables (`CORREOS_EMERGENCIA` y `CORREOS_SOPORTE`) entran con contraseña y código del correo desde el ícono de llave, casi invisible, abajo a la derecha del login.

Para volver a mostrar el ingreso con contraseña a todos: `--set-env-vars LOGIN_CON_CLAVE=si`.

## 7. Respaldos

Cada día a las 02:30 se guardan la base y el `.env` en `/opt/authentik/respaldos`, con 14 días de retención. Falta copiarlos fuera de la VM, a una Storage Account. Prueba la restauración cada trimestre.

## 8. Cambio de contraseña obligatorio en el primer ingreso

`crear_usuarios.py` marca a cada usuario nuevo con el atributo `reset_password: true`. Para que Authentik pida la contraseña nueva:

1. **Personalización → Políticas → Crear → Expression Policy**, nombre `reset_password_check`:
   ```python
   usuario = request.context.get("pending_user")
   return bool(usuario and usuario.attributes.get("reset_password", False))
   ```
2. Otra **Expression Policy**, nombre `reset_password_update`:
   ```python
   usuario = request.context.get("pending_user")
   if usuario and usuario.attributes.get("reset_password", False):
       usuario.attributes["reset_password"] = False
       usuario.save()
       return True
   return False
   ```
3. **Flujos → `default-authentication-flow` → Vinculaciones de etapas:**
   - Crear una etapa **Prompt** llamada `Cambio de clave obligatorio`, con los campos `default-password-change-field-password` y `default-password-change-field-password-repeat` y la política de validación `default-password-change-password-policy`. Orden **25**.
   - Crear una etapa **User Write** llamada `Cambio de clave guardar`, con los valores por defecto. Orden **26**.
   - Las dos deben quedar después de la etapa de contraseña y antes de la de MFA. Revisa los números de orden de esas dos y ajusta si hace falta.
4. En la vinculación de la etapa Prompt, agrega la política `reset_password_check`. En la de User Write, agrega `reset_password_update`.

Para pedir el cambio a un usuario creado a mano: **Directorio → Usuarios → Editar → Atributos**, agrega `reset_password: true`.
