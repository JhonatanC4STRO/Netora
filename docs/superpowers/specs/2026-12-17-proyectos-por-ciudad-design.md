# Proyectos por ciudad, con acceso por usuario

Fecha: 2026-12-17 · Estado: propuesta

## Intención

Hoy Netora tiene tres proyectos fijos en el código («Bogotá · Ejemplo» `demo`, «Bogotá · Red PON» `pon` y «Mi red» `local`). Para agregar o renombrar uno hay que tocar cinco archivos (`index.html`, `app.mjs`, `server.mjs` dos veces y `migrate.mjs`).

El usuario quiere **una red por ciudad** (por ejemplo «Florencia», «Neiva»), gestionada desde la propia app en el servidor publicado (netora.shona.lat), y que **cada usuario vea solo las ciudades que el administrador le asigne**. Habrá o puede haber gente por ciudad que no debe ver ni tocar las redes de otras ciudades.

## Decisiones del usuario

- Un proyecto = la red de una ciudad.
- **Solo el administrador** crea proyectos.
- **Acceso por ciudad:** cada usuario no administrador ve solo las ciudades asignadas.
- **Rol único:** el usuario conserva un solo rol (editor o lector) que vale igual en todas sus ciudades. No hay rol por ciudad.
- **Enfoque de construcción: opción 1** (tabla `projects` + tabla `project_access`).

## Objetivos

- Crear, renombrar, archivar y restaurar ciudades desde la app, solo el administrador.
- Asignar ciudades a cada usuario desde la pantalla de Usuarios que ya existe.
- Que el servidor niegue cualquier lectura o escritura de una ciudad no asignada, aunque se escriba la dirección a mano.
- Que el servidor publicado quede limpio, sin las redes de ejemplo.

## Fuera de alcance

- Rol distinto por ciudad.
- Borrar definitivamente una ciudad o sus versiones (se archiva).
- Copiar o mover elementos entre ciudades.
- Importar un KML en el mismo diálogo de crear ciudad: después de crearla se usa el botón KML que ya existe.
- Vista que combine varias ciudades en un mismo mapa.

## Anti-objetivos (sería un fracaso aunque funcione)

- Que un editor o lector pueda leer datos de una ciudad no asignada por cualquier ruta de la API (red, historial, versiones, trazado de hilos, estadísticas).
- Que la limpieza de ejemplos borre algo distinto de `demo`, `pon` y `local`, o que se repita en un arranque posterior.
- Que se pierda historial: archivar no borra versiones y la app sigue sin permiso de `DELETE` sobre `revisions`.
- Que renombrar rompa enlaces guardados (`#neiva`).
- Cambiar el aspecto de la 0.11 más allá del selector y de los diálogos nuevos.

## Enfoques considerados

1. **Tabla `projects` + tabla `project_access` (elegido).** La base de datos garantiza que no se asigne una ciudad inexistente (clave foránea) y conserva los accesos de una ciudad archivada para cuando se restaure. `revisions` no cambia.
2. **Tabla `projects` + columna con la lista de ciudades en `users`.** Algo menos de código, pero sin integridad: la lista podría apuntar a ciudades que ya no existen.
3. **Base de datos separada por ciudad.** Descartada: complica los respaldos diarios, la vista `cable_routes` y las migraciones sin beneficio para este caso.

## Diseño

### Datos (`schema.sql`, `migrate.mjs`)

```sql
CREATE TABLE IF NOT EXISTS projects (
  id text PRIMARY KEY,            -- nombre interno, fijo: 'neiva'
  name text NOT NULL,             -- nombre visible, renombrable
  archived_at timestamptz,        -- NULL = activo
  center jsonb,                   -- [lat, lng] para abrir una ciudad vacía; opcional
  created_at timestamptz DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS projects_name_active
  ON projects (lower(name)) WHERE archived_at IS NULL;
CREATE TABLE IF NOT EXISTS project_access (
  user_id integer NOT NULL REFERENCES users ON DELETE CASCADE,
  project text NOT NULL REFERENCES projects ON DELETE CASCADE,
  PRIMARY KEY (user_id, project)
);
```

- `revisions.project` sigue siendo texto. Se agrega la clave foránea `revisions.project → projects.id` **después** de sembrar `projects`, para que ninguna versión quede huérfana.
- Permisos de `netora_app`: `SELECT, INSERT, UPDATE` en `projects` (sin `DELETE`); `SELECT, INSERT, DELETE` en `project_access` (quitar un acceso sí borra la fila, no es historial). `revisions` conserva `SELECT, INSERT`.
- **Ejemplos solo en instalaciones locales.** El servidor publicado solo tiene datos de ejemplo (confirmado por el usuario: «solo datos de ejemplo, puedes borrarlos»). Por eso `migrate.mjs` recibe `NETORA_DOMAIN` (se agrega a su `environment` en `compose.yaml`) y:
  - **sin dominio** (equipo local, pruebas): siembra `demo` «Bogotá · Ejemplo», `pon` «Bogotá · Red PON» y `local` «Mi red» con `ON CONFLICT DO NOTHING`, junto con su versión 1 como hoy. Las pruebas del navegador dependen de `demo`.
  - **con dominio**: no siembra ejemplos. El servidor arranca sin ciudades y el administrador crea la primera.
- **Limpieza única en el servidor.** Con dominio, y solo en la migración que crea la tabla `projects` por primera vez, `migrate.mjs` (que corre como superusuario) borra las versiones de `demo`, `pon` y `local` antes de crear la clave foránea. Es la única vez que se borran versiones y ocurre fuera de la app; `netora_app` sigue sin `DELETE` sobre `revisions`. El respaldo diario previo queda en `backups/` por si hiciera falta. En arranques posteriores no se vuelve a ejecutar.
- **Sin transición de accesos.** Como el servidor queda sin ciudades y en local el usuario es administrador, no hace falta repartir accesos al actualizar: los usuarios no administradores empiezan sin ciudades hasta que el administrador se las asigne.

### Nombre interno

- Se genera al crear la ciudad a partir del nombre visible: minúsculas, sin tildes, cualquier otro carácter pasa a `-`, sin guiones repetidos ni en los extremos, máximo 40 caracteres. «Neiva» → `neiva`; «San José del Guaviare» → `san-jose-del-guaviare`.
- Si ya existe (aunque esté archivado), se agrega `-2`, `-3`…
- **Reservados**, porque chocarían con rutas de la API: `users`, `me`, `login`, `logout`, `password`, `health`, `projects`, `config`. Se les agrega `-2`.
- No cambia nunca. Renombrar solo cambia `name`.
- Formato válido en todo el servidor: `^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$`.
- La función vive en un módulo propio (`projects.mjs`) con pruebas unitarias.

### Nombre visible

- 1 a 60 caracteres, sin espacios al principio ni al final.
- Único entre las ciudades activas, sin distinguir mayúsculas.

### Regla de acceso (servidor)

Un usuario puede usar la ciudad `p` si:

- `p` existe y no está archivada, **y**
- el usuario es administrador (incluye el acceso local sin contraseña), **o** existe la fila `(usuario, p)` en `project_access`.

Si no cumple, la respuesta es **404 «Ruta inexistente»**, igual que una ciudad que no existe, para no revelar qué ciudades hay.

La regla se aplica en una sola función y la usan **todas** las rutas por ciudad: `GET/PUT /api/{p}`, `/api/{p}/fiber`, `/api/{p}/stats`, `/api/{p}/versions` y `/api/{p}/versions/{n}`. Las expresiones regulares fijas `(local|demo|pon)` se reemplazan por el formato válido de nombre interno más esta comprobación. La escritura sigue exigiendo además `canEdit` (editor o administrador).

Una ciudad archivada no la abre nadie, ni el administrador, hasta restaurarla.

### API nueva o ampliada

- `GET /api/projects`: ciudades activas a las que el usuario tiene acceso, ordenadas por nombre (`[{ id, name }]`). Con `?all=1` y rol administrador: todas, incluidas las archivadas, con `archivedAt`.
- `POST /api/projects` (solo administrador) `{ name }`: crea la ciudad y su versión 1 vacía (`empty()` de `model.mjs`) con el administrador como autor, en una transacción. Devuelve `{ id, name }`.
- `PUT /api/projects/{id}` (solo administrador) `{ name?, archived? }`: renombra, archiva o restaura. Restaurar valida que el nombre no choque con una ciudad activa; si choca, 409 con un mensaje que pida renombrar primero.
- `GET /api/users`: cada usuario incluye `projects: [id…]`.
- `POST /api/users` y `PUT /api/users/{id}`: aceptan `projects: [id…]` con ids de **ciudades activas**. En una transacción se reemplaza solo la parte activa de la lista del usuario: los accesos a ciudades archivadas no se tocan, para que vuelvan al restaurarlas. Un id inexistente o archivado → 400. *(Decisión de diseño.)*
- **Administradores y cambios de rol** *(decisión de diseño, pensada para no filtrar datos):*
  - Mientras el rol es administrador, su lista se ignora (ve todo), pero no se borra.
  - Al guardar a alguien como editor o lector, su acceso queda **exactamente** en las casillas enviadas en ese mismo guardado. Así, a un administrador que baja de rol no le quedan todas las ciudades por accidente.
  - En la pantalla, al cambiar el desplegable de «Administrador» a otro rol, las casillas muestran el acceso guardado del usuario (normalmente ninguna), **nunca todas marcadas**.

### Interfaz

**Selector de proyecto (barra superior).** Mismo `<select>` de hoy, pero las opciones salen de `GET /api/projects`. Para el administrador, al final va un separador y «Gestionar ciudades…», que abre el diálogo en lugar de cambiar de proyecto.

**Ciudad al abrir la app.**
1. La del enlace (`#neiva`), si el usuario tiene acceso.
2. Si no, la última usada en este navegador (`localStorage` `netora.project`), si tiene acceso.
3. Si no, la primera de la lista.

Si el enlace pedía una ciudad sin acceso, se abre la que corresponda y se muestra un aviso breve: «No tienes acceso a esa ciudad». Las direcciones antiguas `#proyecto/inicio` siguen llevando a `#proyecto`.

**Sin ciudades.** Un usuario no administrador sin ciudades ve en el panel «Aún no tienes ciudades asignadas. Pídele acceso al administrador.» y el selector queda deshabilitado. Un administrador sin ninguna ciudad (el servidor recién actualizado) ve «Aún no hay ciudades» con el botón «Crear ciudad», que abre el diálogo de gestión. En ambos casos no se carga ninguna red ni se permite guardar.

**Diálogo «Gestionar ciudades» (administrador).** Se abre con el mismo estilo de los diálogos actuales:

```
CIUDADES
[ Nombre de la nueva ciudad      ] [Crear]

Activas
  Bogotá · Ejemplo        [Renombrar] [Archivar]
  Neiva                   [Renombrar] [Archivar]
Archivadas
  Pitalito (archivada el 3 dic)       [Restaurar]
```

- Crear lleva directamente a la ciudad nueva (vacía).
- **Dónde abre el mapa una ciudad vacía** *(decisión de diseño)*: hoy una red vacía abre sobre Bogotá (`setView([4.657, -74.061], 15)`). Al crear la ciudad, la app busca su nombre en Nominatim, como hace la búsqueda de direcciones que ya existe (`geocode` en `app.mjs`), pero sin limitarse a la zona visible y con `countrycodes=co`, y guarda ese centro en `projects.center` (`jsonb` `[lat, lng]`, opcional). Una ciudad sin elementos abre ahí; si la búsqueda falla, abre sobre Bogotá como hoy y el administrador puede ubicarla con el buscador. Cuando la ciudad ya tiene elementos, manda el encuadre de la red como hoy. Esto agrega la columna `center` a la tabla del apartado «Datos».
- Archivar pide confirmación: «Neiva dejará de aparecer para todos. Sus versiones se conservan y puedes restaurarla.» Si es la ciudad abierta, después de archivar se pasa a otra.

**Pantalla de Usuarios (ya existe en `account.mjs`).** Cada fila de usuario y el formulario de usuario nuevo suman las casillas de ciudades activas. Para administradores se muestran marcadas y deshabilitadas, con la nota «El administrador ve todas las ciudades».

**Modo local** (sin dominio y sin contraseña): el usuario local es administrador, así que ve todas las ciudades y puede gestionarlas. La pantalla de Usuarios sigue sin existir en ese modo.

### Lo que se conserva

- `revisions`, el historial, el guardado con control de versión (409 si otro guardó antes) y `cable_routes` no cambian.
- El arreglo de nombres de ejemplo (`visibleName` para `project !== "local"`) se mantiene tal cual.
- En instalaciones locales, `demo`, `pon` y `local` quedan como ciudades normales que se pueden renombrar o archivar.

## Pruebas

- **Unitarias (`node --test`):** generación del nombre interno (tildes, símbolos, largo, colisiones, reservados) y la regla de acceso como función pura si se puede separar de la consulta.
- **Navegador con autenticación** (ampliar `auth-smoke.mjs` o crear `projects-smoke.mjs`, contra una copia aparte como indica el README):
  - el administrador crea una ciudad, la renombra, la archiva y la restaura;
  - un editor con solo «Neiva» ve solo «Neiva» en el selector, y recibe 404 en `GET /api/demo`, `/api/demo/versions`, `/api/demo/fiber` y `PUT /api/demo`;
  - un lector con acceso puede leer pero no guardar (403);
  - un usuario sin ciudades ve el aviso;
  - nadie abre una ciudad archivada.
- **Migración:** sobre una copia de la base actual, (a) sin dominio: los tres ejemplos quedan como ciudades con su historial; (b) con dominio: se borran solo `demo`, `pon` y `local`, el administrador ve «Aún no hay ciudades», y un segundo arranque no borra una ciudad creada después (aunque su nombre interno coincida con un ejemplo, como una ciudad llamada «Pon» → `pon`).
- `npm test`, `map-entry-smoke.mjs` y `smoke.mjs` siguen pasando.

## Documentación

- README: sección corta «Ciudades y accesos» (crear, archivar, asignar) y aviso en «Actualizar» de que esta versión borra una sola vez las redes de ejemplo del servidor publicado y que los usuarios no administradores quedan sin ciudades hasta que el administrador se las asigne.

## Lo que queda a criterio de quien construye

- Ubicación exacta del código nuevo en `server.mjs` y `app.mjs`, siguiendo el estilo actual (sin frameworks).
- Textos menores de botones y avisos, en español y en el tono actual.
- Si la comprobación de acceso se hace con una consulta por solicitud o se agrupa con la de sesión, mientras se cumpla para todas las rutas por ciudad.
