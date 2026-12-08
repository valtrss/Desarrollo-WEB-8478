// Panel interno: cocina, despacho, caja y administracion.
//
// Esta pantalla existe para cerrar el recorrido del personal, que hasta ahora
// solo vivia en el backend. Usa tres caminos distintos a proposito, porque
// cada uno demuestra una cosa:
//
//   S26  GET  /api/v1/dispatch/orders      la cola de trabajo        (despacho, administrador)
//   S25  PUT  /api/v1/orders/:id/status    avanzar un pedido         (administrador, cajero)
//   S31  GET  /api/v1/reports/sales        el reporte de ventas      (dueno, administrador)
//   GraphQL  panelDueno                    analytics + orders juntos (dueno, administrador)
//
// Ninguna de esas listas de roles esta escrita aqui. El navegador pide, y el
// API Gateway decide. Si el perfil no corresponde, la respuesta es 403 y la
// seccion lo dice en pantalla en vez de esconderse: esconder un boton no es
// un control de acceso, y queremos que se vea quien manda.

import {
  api, graphql, pesos, sesion, pintarNavegacion, mostrarAviso, limpiarAviso,
} from './api.js';

const ESTADOS = {
  pendiente_pago: 'warning',
  pagado: 'success',
  en_preparacion: 'info',
  en_despacho: 'info',
  entregado: 'secondary',
  anulado: 'danger',
};

// El siguiente paso natural de la cocina. Anular es otra cosa y no va aqui:
// esta pantalla hace avanzar pedidos, no cancelarlos.
const SIGUIENTE = {
  pagado: 'en_preparacion',
  en_preparacion: 'en_despacho',
  en_despacho: 'entregado',
};

const NOMBRE_ESTADO = {
  pagado: 'pagado',
  en_preparacion: 'en preparacion',
  en_despacho: 'en despacho',
  entregado: 'entregado',
};

const EXPLICACION_ROL = {
  administrador: 'Tu perfil ve y opera todo el panel.',
  cajero: 'Tu perfil puede hacer avanzar pedidos, pero no consultar los reportes del negocio.',
  despacho: 'Tu perfil ve la cola de trabajo, pero no cambia estados ni consulta ventas.',
  dueno: 'Tu perfil consulta el negocio, pero no opera la cola de cocina.',
  cliente: 'Tu perfil es de cliente: ninguna seccion de esta pantalla esta habilitada para ti.',
  invitado: 'Estas como invitado: ninguna seccion de esta pantalla esta habilitada.',
};

// Lo que respondio el gateway a cada llamada, para la tabla de evidencia.
const respuestas = new Map();

function anotar(clave, estado, detalle) {
  respuestas.set(clave, { estado, detalle });
  pintarPermisos();
}

// Traduce un error del gateway a algo que se pueda leer en pantalla y grabar.
function describir(error) {
  if (error.estado === 403) return 'Tu perfil no tiene permiso para esta seccion.';
  if (error.estado === 401) return 'La sesion vencio. Vuelve a entrar.';
  return error.message;
}

// --- cola de cocina y despacho (S26) ----------------------------------------
async function cargarCola() {
  const caja = document.getElementById('lista-cola');
  try {
    const { data } = await api('/api/v1/dispatch/orders');
    anotar('cola', 200, `${data.length} pedidos en cola`);

    if (data.length === 0) {
      caja.innerHTML = '<p class="text-secondary mb-0">No hay pedidos pagados esperando.</p>';
      return;
    }

    caja.innerHTML = data.map((pedido) => {
      const hacia = SIGUIENTE[pedido.estado];
      const lineas = pedido.items
        .map((i) => `<li>${i.cantidad} x ${i.nombre} <span class="text-secondary">(${i.formato})</span></li>`)
        .join('');
      // El boton solo se dibuja si el estado admite un paso siguiente. Igual,
      // quien decide si la persona puede apretarlo es el servidor.
      const boton = hacia
        ? `<button class="btn btn-sm btn-nonna" data-pedido="${pedido.pedidoId}" data-hacia="${hacia}">
             Pasar a ${NOMBRE_ESTADO[hacia]}
           </button>`
        : '';
      return `
        <div class="border rounded p-3">
          <div class="d-flex flex-wrap justify-content-between align-items-center gap-2">
            <div>
              <code>${pedido.pedidoId}</code>
              <span class="badge text-bg-${ESTADOS[pedido.estado] ?? 'secondary'} ms-2">${pedido.estado}</span>
            </div>
            ${boton}
          </div>
          <ul class="small mb-1 mt-2">${lineas}</ul>
          <p class="small text-secondary mb-0">${pedido.comuna} &middot; ${pedido.direccionEntrega}</p>
        </div>`;
    }).join('');

    for (const boton of caja.querySelectorAll('button[data-pedido]')) {
      boton.addEventListener('click', () => avanzar(boton.dataset.pedido, boton.dataset.hacia));
    }
  } catch (error) {
    anotar('cola', error.estado, describir(error));
    caja.innerHTML = `<p class="text-secondary mb-0">${describir(error)}</p>`;
  }
}

// --- avanzar un pedido (S25) ------------------------------------------------
async function avanzar(pedidoId, hacia) {
  limpiarAviso('aviso');
  try {
    const resultado = await api(`/api/v1/orders/${pedidoId}/status`, {
      metodo: 'PUT', cuerpo: { estado: hacia },
    });
    anotar('estado', 200, `${pedidoId} quedo en ${resultado.estado}`);
    mostrarAviso('aviso', `El pedido ${pedidoId} quedo en "${NOMBRE_ESTADO[hacia]}".`);
    // Se vuelve a pedir la cola al servidor en lugar de arreglar la pantalla
    // a mano: lo que vale es lo que quedo guardado, no lo que creemos.
    cargarCola();
    cargarResumen();
  } catch (error) {
    anotar('estado', error.estado, describir(error));
    mostrarAviso('aviso', describir(error), 'danger');
  }
}

// --- resumen del dia: agregacion GraphQL de analytics + orders --------------
async function cargarResumen() {
  const caja = document.getElementById('datos-resumen');
  try {
    const { panelDueno } = await graphql(
      'query { panelDueno { dia totalVentas cantidadPedidos pedidosEnCola } }'
    );
    anotar('graphql', 200, 'agregacion entregada');
    caja.innerHTML = `
      <dt class="col-7 fw-normal text-secondary">Dia</dt><dd class="col-5 text-end">${panelDueno.dia}</dd>
      <dt class="col-7 fw-normal text-secondary">Ventas</dt><dd class="col-5 text-end">${pesos(panelDueno.totalVentas)}</dd>
      <dt class="col-7 fw-normal text-secondary">Pedidos</dt><dd class="col-5 text-end">${panelDueno.cantidadPedidos}</dd>
      <dt class="col-7 fw-normal text-secondary">En cola</dt><dd class="col-5 text-end">${panelDueno.pedidosEnCola}</dd>`;
  } catch (error) {
    // GraphQL responde 200 con un error adentro cuando el permiso falla, asi
    // que aqui no hay codigo HTTP que mostrar: se anota el mensaje tal cual.
    anotar('graphql', error.estado ?? 'rechazo', error.message);
    caja.innerHTML = `<dd class="col-12 text-secondary mb-0">${error.message}</dd>`;
  }
}

// --- reporte de ventas (S31) ------------------------------------------------
function haceDias(dias) {
  const fecha = new Date();
  fecha.setDate(fecha.getDate() - dias);
  return fecha.toISOString().slice(0, 10);
}

async function cargarVentas() {
  const caja = document.getElementById('datos-ventas');
  try {
    const reporte = await api(`/api/v1/reports/sales?from=${haceDias(6)}&to=${haceDias(0)}`);
    anotar('reportes', 200, `${reporte.series.length} dias con ventas`);

    if (reporte.series.length === 0) {
      caja.innerHTML = '<p class="text-secondary small mb-0">Todavia no hay ventas en el rango.</p>';
      return;
    }
    const filas = reporte.series.map((s) => `
      <tr>
        <td>${s.periodo}</td>
        <td class="text-end">${s.pedidos}</td>
        <td class="text-end">${pesos(s.ventas)}</td>
      </tr>`).join('');
    caja.innerHTML = `
      <table class="table table-sm small mb-0">
        <thead><tr><th>Dia</th><th class="text-end">Pedidos</th><th class="text-end">Ventas</th></tr></thead>
        <tbody>${filas}</tbody>
        <tfoot>
          <tr class="fw-semibold">
            <td>Total</td>
            <td class="text-end">${reporte.cantidadPedidos}</td>
            <td class="text-end">${pesos(reporte.totalVentas)}</td>
          </tr>
        </tfoot>
      </table>`;
  } catch (error) {
    anotar('reportes', error.estado, describir(error));
    caja.innerHTML = `<p class="text-secondary small mb-0">${describir(error)}</p>`;
  }
}

// --- tabla de evidencia -----------------------------------------------------
const SECCIONES = [
  { clave: 'cola',     nombre: 'Cola de cocina',   ruta: 'S26 GET /dispatch/orders',   roles: 'despacho, administrador' },
  { clave: 'estado',   nombre: 'Avanzar pedido',   ruta: 'S25 PUT /orders/:id/status', roles: 'administrador, cajero' },
  { clave: 'graphql',  nombre: 'Resumen del dia',  ruta: 'GraphQL panelDueno',         roles: 'dueno, administrador' },
  { clave: 'reportes', nombre: 'Ventas',           ruta: 'S31 GET /reports/sales',     roles: 'dueno, administrador' },
];

function pintarPermisos() {
  document.getElementById('tabla-permisos').innerHTML = SECCIONES.map((s) => {
    const r = respuestas.get(s.clave);
    let celda = '<span class="text-secondary">sin probar</span>';
    if (s.clave === 'estado' && !r) {
      celda = '<span class="text-secondary">se prueba al apretar el boton</span>';
    } else if (r) {
      const color = r.estado === 200 ? 'success' : 'danger';
      celda = `<span class="badge text-bg-${color}">${r.estado}</span>
               <span class="small text-secondary ms-2">${r.detalle}</span>`;
    }
    return `<tr>
      <td>${s.nombre}</td>
      <td><code class="small">${s.ruta}</code></td>
      <td class="small text-secondary">${s.roles}</td>
      <td>${celda}</td>
    </tr>`;
  }).join('');
}

// --- arranque ---------------------------------------------------------------
function iniciar() {
  pintarNavegacion();

  if (!sesion.token) {
    document.getElementById('zona-sin-sesion').classList.remove('d-none');
    return;
  }

  const rol = sesion.perfil?.rol ?? 'cliente';
  document.getElementById('zona-panel').classList.remove('d-none');
  document.getElementById('etiqueta-rol').textContent = rol;
  document.getElementById('explicacion-rol').textContent =
    EXPLICACION_ROL[rol] ?? 'Tu perfil no tiene secciones habilitadas aqui.';
  document.getElementById('btn-refrescar').addEventListener('click', () => {
    cargarCola();
    cargarResumen();
    cargarVentas();
  });

  pintarPermisos();
  // Las tres se piden en paralelo y cada una se dibuja cuando llega: si una
  // esta prohibida, las otras no tienen por que esperarla.
  cargarCola();
  cargarResumen();
  cargarVentas();
}

iniciar();
