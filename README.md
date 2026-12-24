# Netora · 0.11

Editor de redes de fibra óptica. Node 24, Leaflet, MapLibre y PostgreSQL 16 con PostGIS en Docker. Funciona en dos modos:

- **Local**, sin dominio: responde solo en 127.0.0.1 y no pide contraseña. Es para probar en un equipo.
- **Servidor**, con NETORA_DOMAIN en .env: Caddy publica HTTPS con certificado automático y cada persona entra con su usuario. En cuanto existe un dominio el inicio de sesión es obligatorio.

Los mapas de calles y satélite se piden desde el navegador a OpenFreeMap, OpenStreetMap y Esri, y el área visitada se comunica a esos proveedores. Las direcciones escritas en el buscador se envían a Nominatim de OpenStreetMap. Para mucho uso revisa la política de OpenStreetMap en https://operations.osmfoundation.org/policies/tiles/.

## Instalar en un equipo (modo local)

Descomprime el paquete en una carpeta nueva y ejecuta en Bash:

```bash
docker compose version
umask 077
test -e .env || printf 'DB_PASSWORD=%s\nAPP_DB_PASSWORD=%s\n' "$(openssl rand -hex 32)" "$(openssl rand -hex 32)" > .env
docker compose up -d --build --wait
curl -fsS http://127.0.0.1:8080/api/health
```

Abre http://127.0.0.1:8080. Si el puerto está ocupado agrega PORT=8081 a .env. El proyecto se llama netora-codex: verifica que no haya otra instalación con ese nombre y conserva .env junto al volumen de datos. Si vienes de la 0.9, agrega solo la línea APP_DB_PASSWORD a tu .env.

Al arrancar, el servicio migrate crea las tablas y el usuario de base netora_app, sin privilegios de superusuario y sin permiso para borrar versiones, y la aplicación se conecta con él. El servicio backup guarda una copia diaria verificada en la carpeta backups.

Para la vista Híbrido (satélite de Esri con nombres de calles) agrega a .env una clave de ArcGIS Location Platform de tipo aplicación pública con solo el privilegio de mapas base: ARCGIS_KEY=tu_clave. La clave llega al navegador, por eso no debe tener otros permisos. Sin ella el botón no aparece. El plan gratuito incluye 2.000.000 de baldosas al mes. Sin método de pago, Esri suspende el servicio al agotarse y Netora muestra un aviso para usar OSM.

## Publicar en un servidor

Requisitos:

1. Un equipo Linux encendido de forma permanente con Docker Engine y el complemento Compose, al menos 2 GB de RAM y 10 GB libres.
2. Un registro DNS de tipo A del dominio (por ejemplo netora.miempresa.com) hacia la IP pública de ese equipo.
3. En un equipo propio, el router debe reenviar los puertos 80 y 443 (TCP, y 443 UDP) hacia la IP local del servidor, y el firewall debe permitirlos. Con IP pública dinámica usa un servicio de DNS dinámico.
4. No publiques el puerto 8080. Compose solo lo abre en 127.0.0.1. Si otro programa usa el 80 o el 443 en otra interfaz del equipo (por ejemplo Tailscale), agrega a .env PUBLIC_BIND con la IP local a la que reenvía el router, por ejemplo PUBLIC_BIND=192.168.1.13. Si el 8080 está ocupado, agrega PORT=8090.

**Con un túnel de Cloudflare** (recomendado si no puedes abrir puertos en el router o tienes CGNAT): si cloudflared ya corre en el equipo, responde "s" a la pregunta del túnel. Netora no inicia Caddy. En Cloudflare Zero Trust > Networks > Tunnels > tu túnel > Public hostnames agrega el subdominio (por ejemplo netora.shona.lat) con el servicio HTTP localhost:8090, o el puerto de PORT. Si ya existía un registro A con ese nombre en DNS, bórralo antes, porque Cloudflare crea el suyo. En este modo no hace falta reenviar puertos ni PUBLIC_BIND.

Copia el ZIP al servidor, descomprímelo en una carpeta nueva y ejecuta:

```bash
bash instalar-servidor.sh
```

El script genera .env con contraseñas aleatorias, pide el dominio y la clave de Esri, comprueba el DNS y los puertos, construye e inicia todo y crea el primer administrador. Muestra una contraseña temporal que se cambia al entrar. Para otro administrador o para recuperar el acceso:

```bash
docker compose exec app node admin.mjs correo@empresa.com "Nombre"
```

Después:

- **Usuarios:** el administrador los crea desde el botón de cuenta, arriba a la derecha, con el rol Editor (dibuja y modifica), Lector (solo consulta) o Administrador. Cada persona recibe una contraseña temporal. Las sesiones duran 7 días. Tras 10 intentos fallidos en 15 minutos se bloquea el acceso desde esa dirección y ese correo. Cada versión guarda quién la hizo.
- **Clave de Esri:** en el panel de ArcGIS restringe la clave a https://tu-dominio (referrer).
- **Actualizar:** reemplaza los archivos por los del ZIP nuevo, conserva .env, backups y los volúmenes, y vuelve a ejecutar bash instalar-servidor.sh. Nunca uses docker compose down -v, porque borra los datos. Esta versión borra una sola vez las redes de ejemplo del servidor publicado. Los usuarios que no son administradores quedan sin ciudades hasta que se las asignes. Esta actualización no se puede deshacer: justo antes de actualizar a esta versión haz una copia con el comando de respaldo de «Datos y mantenimiento» (con `umask 077` antes): `docker compose exec -T db pg_dump -U postgres -d netora -Fc > "netora-$(date +%F-%H%M%S).dump"`. Volver a la versión anterior no se logra reinstalando su ZIP: hay que restaurar esa copia en un volumen nuevo.
- **Respaldos:** quedan en la carpeta backups y se conservan BACKUP_DAYS días (14 por defecto). Cópialos fuera del servidor con regularidad.

Para restaurar una copia y comprobarla en una base de prueba con nombre nuevo:

```bash
docker compose exec -T db createdb -U postgres netora_prueba
docker compose exec -T db pg_restore -U postgres --exit-on-error -d netora_prueba < backups/netora-AAAA-MM-DD-HHMM.dump
docker compose exec -T db psql -U postgres -d netora_prueba -c 'SELECT project,max(version) FROM revisions GROUP BY project'
```

Para revisar el estado usa docker compose ps y docker compose logs app caddy backup.

## Ciudades y accesos

Cada ciudad es una red independiente (un proyecto) con su propio mapa, inventario e historial. Solo el administrador crea y administra ciudades. Hay un rol único por usuario y el acceso se concede por ciudad.

1. **Crear.** En el selector de ciudad pulsa Gestionar ciudades… (solo lo ve el administrador), escribe el nombre y pulsa Crear. Se genera un enlace propio para la ciudad.
2. **Renombrar.** En el mismo diálogo cambia el nombre. El enlace no cambia, así que los marcadores y enlaces compartidos siguen funcionando.
3. **Archivar y restaurar.** Archivar oculta la ciudad del selector sin borrar su inventario ni su historial. Desde Archivadas puedes restaurarla.
4. **Asignar acceso.** En Usuarios marca las ciudades de cada persona. Quien no tiene una ciudad marcada no la ve en el selector y su enlace responde como si no existiera. El administrador ve todas.
5. **Usuarios nuevos.** Se crean sin ciudades. Hasta que el administrador les asigne alguna, entran pero no ven ninguna red.
6. **Servidor sin ciudades.** Un servidor recién instalado no trae ejemplos. Entra como administrador y crea la primera ciudad.

## Probar

En modo local el selector de ciudad ofrece tres redes de ejemplo (Bogotá · Ejemplo, Bogotá · Red PON y Mi red). En un servidor publicado no hay ejemplos: el administrador crea las ciudades (ver Ciudades y accesos).

1. En Bogotá · Ejemplo selecciona Cliente 01 y pulsa Trazar hilo. La ruta llega a Central Norte pasando por el hilo 3 de Distribución 01.
2. En Mufa 01 separa la unión de Troncal 01 H1 con Distribución 01 H3. Vuelve a trazar. La ruta termina en la mufa. Deshaz el cambio con la flecha superior.
3. Cambia a Mi red para trabajar desde cero. Desplázate hasta tu zona. Pulsa Nodo y luego el mapa. Crea una OLT, una mufa y una ONU.
4. Pulsa Cable, elige origen, marca vértices opcionales y pulsa el destino. Repite para el otro tramo. En la mufa elige dos extremos libres y pulsa Fusionar. Esc cancela la herramienta.
5. Cada cambio guarda una nueva versión. Si otra pestaña escribió primero, recarga. Deshacer conserva hasta 20 pasos durante la sesión de la página. El ejemplo también guarda los cambios.

## Página de presentación

La landing pública está en `/` (la antigua `/inicio` redirige ahí); el inicio de sesión tiene su propia página en `/login` (`public/login.html`, `login.css`, `login.mjs`) y `/app` sin sesión redirige ahí; la app está en `/app`, que muestra un esqueleto de carga si la red tarda más de 0,3 s en dibujarse. Son archivos estáticos sin build: `public/landing.html`, `public/landing.css` (los tokens de color, tipografía y espaciado están al inicio) y `public/landing.mjs` (iconos, menú móvil y aparición progresiva). Las ilustraciones están en `public/img/landing/` en WebP. Inter se sirve desde `@fontsource-variable/inter`, porque la política de seguridad no permite fuentes externas. `landing-smoke.mjs` revisa la página en escritorio, tablet y celular: menú con teclado, que no haya desbordamiento horizontal, enlaces válidos y movimiento reducido. Con `LANDING_PREVIEW=<carpeta/prefijo>` también guarda capturas.

## Bandeja visual y edición

En Mufa 01 abre la bandeja. Selecciona dos cables y pulsa un extremo libre de cada lado. Puedes completar los pares de igual número disponibles antes de guardar. Los tubos se representan en grupos fijos de 12 hilos. Confirma el código de colores con el fabricante. La vista de cable indica fusiones, no disponibilidad de servicio. Arrastra nodos seleccionados o vértices de cables. El botón GeoJSON exporta la geometría sin fusiones.

## Red PON

Selecciona Bogotá · Red PON. Abre Árbol óptico y selecciona un destino. En Caja NAP 01 elige un puerto, asigna un extremo libre o selecciona Sin conectar y pulsa Aplicar. Se admite un divisor por NAP o mufa con 2, 4, 8, 16, 32 o 64 salidas. Las conexiones se deducen del inventario, sin telemetría de la OLT. La prueba node pon-smoke.mjs modifica y repone el puerto 1 del ejemplo original con Edge.

## ODF, rosetas y reservas

Con Nodo crea un ODF de 24 puertos o una roseta de un puerto. Dibuja dos cables que terminen allí. Selecciona el puerto y un hilo libre de cada cable. Al conectar, el árbol incluye el puerto en ambos sentidos. Las cámaras son referencias de ubicación. En la ficha de cada cable guarda las reservas de los extremos en metros enteros. El árbol suma las reservas al recorrido estimado. El trazado cartográfico sigue mostrando solo la geometría. La prueba node field-smoke.mjs usa datos simulados en Edge.

## Capas y simulación de corte

En Bogotá · Red PON, abre Capas del mapa y oculta ONU/ONT. Desde el inventario elige Troncal 01 y pulsa Simular corte. En el ejemplo original dos clientes pierden la ruta. Finaliza y prueba Acometida 01 para ver solo uno. La simulación muestra temporalmente toda la red y compara la conectividad desde las OLT antes y después de excluir todos los hilos del cable. No mide señal ni confirma conmutación de respaldo. Los filtros se reinician al recargar. Prueba de lectura en Edge con node cut-smoke.mjs.

## Presupuesto óptico

En Explorar abre Presupuesto óptico y elige Cliente 01 del ejemplo PON. Con los parámetros iniciales y el trazado original se estiman −8,71 dBm. Cambia la salida de la OLT de 3 a 4 dBm para comprobar la alerta de exceso. Cada cálculo usa una ruta completa y excluye las otras ramas. El modelo suma longitud con reservas, fusiones, adaptadores, pares adicionales y pérdidas de los divisores. Usa las especificaciones reales de tu red. Los ajustes se descartan al cerrar. Prueba en Edge con node power-smoke.mjs. Simular corte también está disponible desde el inventario.

## Mapa vectorial

Mapa utiliza MapLibre y datos de OpenFreeMap (https://openfreemap.org), OpenMapTiles y OpenStreetMap. Requiere conexión a Internet y WebGL 2. Si no hay soporte gráfico se usa OSM. El proveedor recibe solicitudes de los sectores visibles. Prueba en Edge con node style-smoke.mjs. Para ver Florencia en el buscador superior escribe 1.6168955, -75.608764. También admite enlaces con coordenadas visibles. La búsqueda por dirección queda pendiente.

## Tubos, hilos, mapa Híbrido y usuarios en la versión 0.10

1. En la ficha de un cable elige Hilos por tubo, por ejemplo 4 tubos de 12 para 48 FO, y el Código de colores. El TIA-598 viene incluido. Desde Explorar, Códigos de color permite crear el de cada fabricante con sus 12 colores. Desde la posición 13 los colores se repiten con anillo.
2. El panel del cable agrupa los hilos por tubo e indica cuántos quedan libres. Pulsa un hilo para ver su color, su tubo, a qué está conectado cada extremo y su recorrido en el mapa. Un hilo libre se puede marcar como Reservado o Dañado, con una nota. Esos hilos no se ofrecen en fusiones, bandejas, divisores ni puertos.
3. La ficha del hilo muestra su historial: las versiones en que cambiaron sus fusiones, puertos o estado, con fecha y autor. Se revisan las últimas 500 versiones del proyecto.
4. La vista Híbrido muestra el satélite de Esri con nombres de calles (ver la instalación).
5. Inicio de sesión, roles, HTTPS y respaldos: ver Publicar en un servidor.
6. Pruebas: npm test, y con Edge y el piloto local node fibers-smoke.mjs y node esri-smoke.mjs. node auth-smoke.mjs requiere el piloto iniciado con NETORA_AUTH=1 docker compose up -d app. Crea usuarios @netora.test y los borra al terminar. Después vuelve al modo local con docker compose up -d app.

## Clientes, ocupación, factibilidad e historial en la versión 0.11

1. **Clientes.** En una caja NAP con splitter pulsa Asignar cliente nuevo, llena nombre, dirección, teléfono, contrato y plan, elige el puerto libre y pulsa el mapa donde está el cliente. Netora crea la ONU con esos datos, una acometida de 1 hilo desde la caja y conecta el puerto. En cualquier ONU, Agregar datos del cliente guarda la ficha de una instalación existente. La ficha muestra la caja y el puerto que la alimentan. El buscador del inventario encuentra clientes por nombre, dirección, teléfono o contrato, y el CSV incluye esas columnas.
2. **Puertos reservados.** En el splitter pulsa una salida libre y Reservar puerto, con una nota opcional. Se ve en amarillo, no se ofrece para conectar y Liberar puerto la devuelve.
3. **Ocupación en el mapa.** Cada caja NAP con splitter muestra cuántas salidas libres le quedan: verde con holgura, naranja con una cuarta parte o menos, rojo sin puertos. Se oculta desde Capas del mapa · Ocupación de cajas NAP.
4. **Factibilidad.** Escribe una dirección o unas coordenadas en el buscador del mapa, o haz clic derecho en un punto, y pulsa Factibilidad aquí. Se listan las cajas a menos de 100 a 1000 m, primero las que tienen puertos libres, con distancia en línea recta. Asignar cliente lo crea en ese punto. En Colombia OpenStreetMap suele ubicar la calle pero no siempre el número de la casa: confirma el punto en el mapa, o usa clic derecho.
5. **Historial de versiones.** El botón del reloj lista cada versión guardada con fecha, autor y totales. Al elegir una se ve qué cambió respecto a la anterior. Restaurar esta versión guarda una copia nueva, así que no se pierde nada y se puede deshacer. Las personas con rol lector solo consultan.
6. Pruebas: npm test incluye clients.test.mjs. Las pruebas del navegador escriben en la base, así que conviene correrlas contra una copia aparte:

```bash
PORT=8097 docker compose -p netora-test up -d --build --wait db migrate app
NETORA_URL=http://127.0.0.1:8097 node clients-smoke.mjs
docker compose -p netora-test down -v
```

Todas las pruebas *-smoke.mjs aceptan NETORA_URL. auth-smoke.mjs necesita además COMPOSE_PROJECT_NAME=netora-test y la copia iniciada con NETORA_AUTH=1.

## Pruebas de ciudades

Nunca corras estas pruebas contra tu instalación real: usa pilas aparte con -p y otro PORT.

1. node migrate-check.mjs crea y destruye por sí misma su pila netora-mig (puerto 8099). No necesita preparación. Comprueba que sin dominio se siembran los tres ejemplos y que con dominio se borran una sola vez y no se vuelven a sembrar.
2. Pila con inicio de sesión, para projects-api-smoke.mjs y cities-smoke.mjs (además de auth-smoke.mjs). Crean usuarios @netora.test y los borran al terminar. Se niegan a correr si no defines NETORA_URL y COMPOSE_PROJECT_NAME, y si este último es netora-codex:

```bash
PORT=8097 NETORA_AUTH=1 docker compose -p netora-test up -d --build --wait db migrate app
NETORA_URL=http://127.0.0.1:8097 COMPOSE_PROJECT_NAME=netora-test node projects-api-smoke.mjs
NETORA_URL=http://127.0.0.1:8097 COMPOSE_PROJECT_NAME=netora-test node cities-smoke.mjs
```

3. Pila local sin dominio, para map-entry-smoke.mjs y smoke.mjs. smoke.mjs necesita los datos de ejemplo originales, así que si otras pruebas los modificaron recrea la pila con docker compose -p netora-local-test down -v:

```bash
PORT=8098 docker compose -p netora-local-test up -d --build --wait db migrate app
NETORA_URL=http://127.0.0.1:8098 node map-entry-smoke.mjs
NETORA_URL=http://127.0.0.1:8098 node smoke.mjs
```

Al terminar baja cada pila de prueba con docker compose -p NOMBRE down -v. Nunca uses down -v sin -p.

## Datos y mantenimiento

Se guarda una instantánea JSONB de cada versión. La vista cable_routes calcula las longitudes geográficas de la última versión en metros. Las distancias del navegador son aproximadas y no incluyen reservas. Las revisiones crecen con cada cambio y el límite del editor es de dos millones de caracteres por solicitud. Para redes pequeñas de prueba. El ZIP contiene código y datos de ejemplo, excluye el contenido de la base local.

Respaldo en Bash, desde la carpeta de instalación:

```bash
umask 077
docker compose exec -T db pg_dump -U postgres -d netora -Fc > "netora-$(date +%F-%H%M%S).dump"
```

Guarda copias fuera del servidor. Para comprobar un respaldo usa una base de prueba vacía con nombre nuevo y reemplaza copia.dump por el archivo elegido:

```bash
docker compose exec -T db createdb -U postgres netora_prueba
docker compose exec -T db pg_restore -U postgres --exit-on-error -d netora_prueba < copia.dump
docker compose exec -T db psql -U postgres -d netora_prueba -c 'SELECT project,max(version) FROM revisions GROUP BY project'
```

Para detener usa docker compose stop. Para actualizar vuelve a ejecutar docker compose up -d --build --wait conservando .env, el nombre del proyecto y el volumen. Evita down -v porque elimina los datos.

## Desarrollo y próximas etapas

Ejecuta npm ci y npm test con Node 24. La prueba opcional node smoke.mjs requiere Edge y los datos de demostración originales; ya no usa el puerto 8080: corre en la pila aislada del puerto 8098 (`-p netora-local-test`) descrita en «Pruebas de ciudades». Modifica el ejemplo, genera revisiones y deshace las altas temporales.

1. Añadir puertos PON de la OLT, DIO, múltiples splitters por caja y reservas a mitad de tramo. Hoy se sigue la continuidad física de un hilo hasta un extremo libre, sin inferir servicio activo.
2. Separar inventario en tablas, índices espaciales y cambios incrementales. Llevar fusiones, puertos y carpetas al intercambio KML.
3. Multiempresa con aislamiento por ISP, y copias automáticas fuera del servidor.
4. Validar con una zona real antes de integrar OLT y ERP.










## Planificación y costos en la versión 0.8

1. En Explorar pulsa + Carpeta. Crea un municipio y después un barrio eligiendo el municipio como carpeta superior. El selector filtra el inventario y el mapa incluyendo subcarpetas. Los totales de proyecto conservan toda la red. Eliminar una carpeta mueve su contenido al nivel superior.
2. Selecciona un cable y abre Ficha del cable. Elige una carpeta, tipo y color, registra propietario, fabricante y precio COP por metro. El color de la ficha se ve al volver a Explorar. La selección y el trazado óptico usan naranja. Mientras dibujas Cable puedes deshacer el último vértice.
3. Pulsa Región, marca al menos tres puntos, escribe un nombre y elige el color. Guarda y vuelve a abrir la región desde el listado o su borde. Arrastra un vértice para moverlo o el punto intermedio para agregar otro. Pulsa un vértice para eliminarlo. El límite es 300 puntos sin cruces.
4. El informe regional incluye toda la red dentro del polígono, sin importar la carpeta. Cuenta la porción de cada cable dentro del perímetro más las reservas de extremos interiores o sobre el borde. Es una estimación para sectores locales, redondeada al metro por cable. Las áreas superpuestas se calculan independientemente. El subtotal excluye cables sin precio, mano de obra y demás elementos. GeoJSON incluye los polígonos de toda la red.
5. Para comprobar esta versión usa npm test y node planning-smoke.mjs con Edge y la aplicación local. Esta última prueba usa una copia del ejemplo en memoria.

## Google Earth, regla e informes en la versión 0.9

1. Pulsa KML en la barra superior. Exporta KML o KMZ con nodos, cables con su ficha y regiones. Las fusiones, puertos, divisores y carpetas no se transfieren.
2. En la misma ventana importa un KML o KMZ de hasta 8 MB y 2.000 elementos. Los puntos se convierten en nodos y el tipo se deduce del nombre (NAP, mufa, cliente, OLT, ODF, roseta o cámara; si no, poste). Las líneas abiertas se convierten en cables de 12 hilos salvo que el nombre indique otra cantidad, por ejemplo 24 FO. Los polígonos sin huecos se convierten en regiones. Los extremos sin un punto en la misma posición reciben un poste provisional.
3. Revisa la vista previa y, si hace falta, los tipos de nodo y la cantidad de hilos. Al confirmar se crea una carpeta nueva con todo el lote como una sola versión. Importar dos veces duplica los elementos. No se crean fusiones. Las reservas y precios no válidos se omiten con un aviso.
4. Con la regla pulsa puntos del mapa o nodos para medir la distancia horizontal aproximada por tramos. Esc o Terminar la cierra.
5. Descarga el inventario y los costos de la carpeta elegida en CSV desde Explorar, o el informe de una región desde su panel. El archivo usa punto y coma y coma decimal para Excel en español. En una región ya guardada, Editar en grupo cambia carpeta, propietario, precio o color de sus cables, o la carpeta de sus nodos.
6. Para comprobar esta versión usa npm test y node exchange-smoke.mjs con Edge y la aplicación local. La prueba usa una copia del ejemplo en memoria.
