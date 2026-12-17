# Netora en el celular, para trabajo de campo

Fecha: 2026-12-16 · Estado: propuesta

## Intención

Netora se va a usar mucho en el celular, **en campo**, para dos cosas:

1. **Consultar la red:** dónde estoy, qué caja o mufa tengo cerca, cuántos puertos libres le quedan y por dónde va un hilo.
2. **Agregar clientes** desde el sitio donde se instalan.

Hoy la vista móvil (≤ 760 px) encoge la de escritorio:
- arriba hay 9 botones de solo icono;
- el mapa ocupa el 55 % de la pantalla y el panel el 45 %, con scroll;
- las ventanas emergentes salen centradas y tapan el mapa;
- la app no usa el GPS;
- agregar un cliente lleva varios pasos (abrir la caja, «Asignar cliente nuevo», formulario, pulsar el mapa).

El usuario pidió aprovechar una biblioteca de componentes móviles ya hechos.

## Objetivos

- Que el mapa ocupe toda la pantalla y que el panel sea una hoja inferior arrastrable.
- Que las acciones frecuentes queden al alcance del pulgar, en una barra inferior.
- Que el GPS sirva para ver «mi ubicación», seguirla y centrar el mapa en ella.
- Que agregar un cliente desde donde estoy sea rápido: GPS, cajas cercanas con puertos libres, formulario y listo.
- Que todos los botones midan al menos 44 px para el dedo.

## Fuera de alcance

- Modo sin conexión e instalación como app (PWA). Se puede abordar después.
- Cambios en la vista de escritorio (> 760 px).
- Reescribir el contenido del panel con componentes de Ionic. El HTML que hoy genera app.mjs se conserva y solo cambia el contenedor.

## Lo que haría fracasar esto aunque funcione

- Que la interfaz tape el mapa más que hoy.
- Que el escritorio cargue más lento o cambie.
- Que se rompan las pruebas existentes (`npm test`, smoke).
- Que crear un cliente desde el GPS lo deje en una posición mala sin avisar.

## Restricciones

- No hay paso de compilación (JavaScript plano), y la CSP solo permite `'self'`. Todo se sirve desde node_modules mediante server.mjs.
- La geolocalización exige HTTPS. Producción ya lo tiene (netora.shona.lat) y localhost también cuenta como seguro.
- app.mjs tiene unas 2.900 líneas. El panel se pinta en `#panel` y las ventanas usan `<dialog>.showModal()`.

## Enfoques considerados

- **A. Ionic (`@ionic/core` 9, componentes web) solo en la vista móvil. ← Elegido.** Trae hechos la hoja inferior con puntos de anclaje, la barra de pestañas, el botón flotante, el menú de acciones y los gestos. Cuesta unos 150–250 KB cargados por partes (solo en el celular) y que el servidor sirva una carpeta.
- **B. Un componente ligero de hoja inferior y lo demás con CSS propio.** Pesa menos, pero esos componentes los escribiríamos nosotros. El usuario prefería componentes ya hechos.
- **C. Framework7 u Onsen UI.** Descartado: imponen su propia navegación y páginas, lo que obligaría a reescribir buena parte de app.mjs.

## Diseño

### Carga de Ionic
- server.mjs sirve `node_modules/@ionic/core/dist/ionic/` bajo `/ionic/`, solo GET, con nombres de archivo validados (nada de `..`). También sirve `/ionic.css` (core.css de Ionic).
- app.mjs importa Ionic de forma dinámica solo si `matchMedia("(max-width: 760px)")` coincide al cargar. En escritorio no se descarga nada.
- Tema: los colores de Ionic (`--ion-color-primary`, etc.) se ajustan al verde y naranja actuales de style.css.

### Distribución en el celular
```
┌──────────────────────────────┐
│ Netora  [Proyecto ▾]  ● v17 👤 ↶│  cabecera delgada
├──────────────────────────────┤
│                              │
│           MAPA               │
│        (pantalla completa)   │  ◎ mi ubicación (botón flotante)
│                              │
│ ╭──────────────────────────╮ │
│ │ ── Inventario · 5 nodos  │ │  hoja inferior (asomada)
├──────────────────────────────┤
│ Explorar Buscar (+Cliente) Capas Más │  barra inferior
└──────────────────────────────┘
```
- **Cabecera:** logo, proyecto, estado, cuenta y deshacer. Los 9 botones de herramientas salen de ahí.
- **Barra inferior** (`ion-tab-bar` o `ion-toolbar` con botones): Explorar, Buscar (abre la búsqueda de dirección o coordenadas en la hoja), **+ Cliente** en el centro y destacado, Capas, Más.
- **Más** abre un `ion-action-sheet` con Nodo, Cable, Región, Árbol óptico, Medir, Historial, KML y Centrar red. Cada uno llama a lo mismo que su botón de escritorio, que sigue existiendo en el DOM aunque oculto.
- **Hoja inferior** (`ion-modal` con `breakpoints` [0.12, 0.5, 0.92]): contiene el `#panel` existente, que se mueve dentro de ella sin cambiar cómo se pinta.
  - Con 0.12 asoma una línea, con 0.5 queda a media pantalla y con 0.92 casi completa.
  - El fondo solo se oscurece por encima de 0.5 (`backdropBreakpoint`), así que se puede mover el mapa con la hoja abierta. No se puede cerrar del todo.
  - Al tocar un nodo o cable en el mapa sube a 0.5. Al entrar en un modo de dibujo (nodo, cable, región, medir, ubicar cliente) baja a 0.12.
- **Selector de mapa base** (Mapa, Satélite, Híbrido, OSM): va dentro de Capas en el celular, en lugar de flotar sobre el mapa.
- **Ventanas `<dialog>`** (formularios, árbol óptico…): en el celular se muestran con CSS como hoja anclada abajo, a todo el ancho, con altura máxima del 90 % y scroll interno. No se convierten a Ionic.

### GPS
- Botón flotante «◎» sobre el mapa, abajo a la derecha, por encima de la hoja asomada.
  - Primer toque: activa `watchPosition` (alta precisión), dibuja un punto azul con su círculo de precisión y centra el mapa.
  - Siguientes toques: vuelven a centrar.
  - Toque largo, o tocar cuando ya está centrado: apaga el seguimiento.
- Si el permiso se niega o falla, aparece un aviso breve (`ion-toast`) con el motivo.
- El punto de ubicación no se guarda en la red. Es solo una capa visual.

### + Cliente desde campo
1. Al tocar «+ Cliente», se pide la posición actual.
   - Si la precisión es ≤ 30 m, se usa esa posición.
   - Si es peor o no hay GPS, se avisa y se pide pulsar el mapa (como hoy).
2. La hoja sube a 0.5 con las **cajas NAP más cercanas que tengan puertos libres**: nombre, distancia y «N de M libres», ordenadas por distancia, hasta 5. Se usa el cálculo de carga que ya existe para el tooltip.
3. Al elegir una caja se abre el `clientDialog({ box, pos })` existente, con la posición ya puesta.
4. El cliente queda creado y el mapa lo muestra.

Si no hay cajas con puertos libres, se dice así y se ofrece elegir cualquier caja.

## Pruebas
- Las de siempre: `npm test`, más el smoke con Edge en escritorio, que no debe cambiar.
- Capturas con playwright-core a 390×844 (celular), con geolocalización simulada, para:
  - la vista inicial;
  - la hoja en sus tres alturas;
  - el menú Más;
  - el flujo «+ Cliente» de principio a fin, verificando que la ONU y la acometida queden en la red.
- Unidad: la función que ordena las cajas cercanas con puertos libres va en model.mjs, con su prueba.

## Decisiones tomadas por el constructor (Claude)
- Corte en 760 px, el mismo de hoy.
- Alturas de la hoja: 0.12, 0.5 y 0.92.
- Umbral de precisión del GPS: 30 m.
- Cinco cajas cercanas como máximo, a distancia en línea recta (no por calles).
- Los `<dialog>` se restilizan con CSS y no se migran a Ionic.
- Ionic se carga solo si la pantalla es angosta al abrir. Girar el teléfono o cambiar el tamaño no cambia el modo hasta recargar.
