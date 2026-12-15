/* Agenda Oficina Técnica — web */
(function () {
  'use strict';

  // El color del calendario es el de cada trabajador; el tipo se distingue por su icono.
  const TIPOS = {
    'Reunión':        { color: '#1F3670', ico: '👥' },
    'Cita':           { color: '#0088B3', ico: '📅' },
    'Salida':         { color: '#2E7D4F', ico: '🚗' },
    'Inspección':     { color: '#E36B2F', ico: '🔍' },
    'Vacaciones':     { color: '#C2185B', ico: '🏖️', personal: true },
    'Bolsa de horas': { color: '#5E35B1', ico: '⏱️', personal: true },
    'Tarea':          { color: '#1F3670', ico: '📋', soloJefe: true }
  };
  const ROLES = { tecnico: 'Técnico', inspectora: 'Inspectora', comunicacion: 'Comunicación', revisora_gecor: 'Revisora Gecor', admin: 'Administrador', jefe: 'Jefe' };
  const CLAVE_SESION = 'agendaOT.sesion';

  const $ = (s, r = document) => r.querySelector(s);
  const estado = { token: null, usuario: null, calendario: null, filtroPersona: '', usuarios: [], citaAbierta: null };

  // ------------------------------------------------------------ servidor
  async function api(accion, datos = {}) {
    if (!window.CONFIG || !/^https:\/\//.test(CONFIG.API_URL || '')) {
      throw new Error('Falta configurar la dirección del servidor en config.js.');
    }
    cargando(true);
    try {
      let r;
      try {
        r = await fetch(CONFIG.API_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(Object.assign({ accion, token: estado.token }, datos))
        });
      } catch (e) {
        throw new Error('No hay conexión con el servidor. Revisa tu conexión a internet.');
      }
      let j;
      try { j = await r.json(); } catch (e) { throw new Error('Respuesta no válida del servidor.'); }
      if (!j.ok) {
        const err = new Error(j.error || 'Error desconocido.');
        err.codigo = j.codigo;
        if (j.codigo === 401 && accion !== 'login') { cerrarSesion(); avisar(j.error, true); }
        throw err;
      }
      return j.datos;
    } finally {
      cargando(false);
    }
  }

  let pendientes = 0;
  function cargando(si) {
    pendientes += si ? 1 : -1;
    $('#cargando').hidden = pendientes <= 0;
  }

  let temporizadorAviso;
  function avisar(texto, esError) {
    const el = $('#aviso');
    el.textContent = texto;
    el.classList.toggle('error-aviso', !!esError);
    el.hidden = false;
    clearTimeout(temporizadorAviso);
    temporizadorAviso = setTimeout(() => { el.hidden = true; }, esError ? 6000 : 3500);
  }

  function mostrarError(form, texto) {
    const p = $('.error', form);
    p.textContent = texto || '';
    p.hidden = !texto;
  }

  // ------------------------------------------------------------ sesión
  function guardarSesion() {
    localStorage.setItem(CLAVE_SESION, JSON.stringify({ token: estado.token, usuario: estado.usuario }));
  }

  function cerrarSesion() {
    estado.token = null;
    estado.usuario = null;
    localStorage.removeItem(CLAVE_SESION);
    if (estado.calendario) { estado.calendario.destroy(); estado.calendario = null; }
    document.querySelectorAll('dialog[open]').forEach(d => d.close());
    mostrarPantalla('login');
  }

  function mostrarPantalla(nombre) {
    ['login', 'cambio', 'app'].forEach(n => { $('#pantalla-' + n).hidden = n !== nombre; });
    if (nombre === 'login') setTimeout(() => $('#form-login [name=email]').focus(), 50);
    if (nombre === 'cambio') { $('#form-cambio').reset(); mostrarError($('#form-cambio'), ''); }
  }

  async function entrarEnApp() {
    if (estado.usuario.debeCambiar) { mostrarPantalla('cambio'); return; }
    mostrarPantalla('app');
    const u = estado.usuario;
    btnTg.hidden = !u.telegramDisponible;
    if (!btnTg.hidden) pintarTelegram();
    $('#quien').textContent = u.nombre + ' · ' + ROLES[u.rol];
    const gestor = u.rol === 'admin' || u.rol === 'jefe';
    $('#btn-usuarios').hidden = !gestor;
    $('#filtro-persona').hidden = u.rol !== 'jefe';
    $('#aviso-rol').textContent = u.rol === 'jefe'
      ? 'Ves las citas de todo el equipo.'
      : 'Solo tú y el jefe veis tus citas.';
    iniciarCalendario();
    if (u.rol === 'jefe') cargarPersonas();
  }

  $('#form-login').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    mostrarError(f, '');
    const boton = $('button[type=submit]', f);
    boton.disabled = true;
    try {
      const r = await api('login', { email: f.email.value, clave: f.clave.value });
      estado.token = r.token;
      estado.usuario = r.usuario;
      guardarSesion();
      f.reset();
      entrarEnApp();
    } catch (e) {
      mostrarError(f, e.message);
    } finally {
      boton.disabled = false;
    }
  });

  async function cambiarClave(form) {
    mostrarError(form, '');
    if (form.nueva.value !== form.repetir.value) { mostrarError(form, 'Las contraseñas nuevas no coinciden.'); return false; }
    try {
      const r = await api('cambiarClave', { actual: form.actual.value, nueva: form.nueva.value });
      estado.token = r.token;
      estado.usuario = r.usuario;
      guardarSesion();
      form.reset();
      return true;
    } catch (e) {
      mostrarError(form, e.message);
      return false;
    }
  }

  $('#form-cambio').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (await cambiarClave(ev.target)) { avisar('Contraseña guardada.'); entrarEnApp(); }
  });

  $('#btn-mi-clave').addEventListener('click', () => {
    $('.menu-usuario').open = false;
    const f = $('#form-mi-clave');
    f.reset();
    mostrarError(f, '');
    $('#dlg-mi-clave').showModal();
  });

  $('#form-mi-clave').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (await cambiarClave(ev.target)) { $('#dlg-mi-clave').close(); avisar('Contraseña cambiada.'); }
  });

  // ------------------------------------------------------------ avisos en Telegram
  const btnTg = document.createElement('button');
  btnTg.type = 'button';
  btnTg.id = 'btn-telegram';
  btnTg.textContent = 'Avisos en el móvil (Telegram)';
  btnTg.hidden = true;
  $('#btn-mi-clave').after(btnTg);

  const dlgTg = document.createElement('dialog');
  dlgTg.id = 'dlg-telegram';
  dlgTg.innerHTML = `
    <form method="dialog">
      <h2>Avisos en el móvil</h2>
      <div data-paso="inactivo">
        <p data-tg="explica">Recibe un aviso en Telegram cada vez que te asignen una reunión, cita, salida o inspección.</p>
        <ol style="padding-left:20px;line-height:1.5">
          <li>Pulsa <b>Abrir Telegram</b> y, en el chat del bot, pulsa <b>Iniciar</b>.</li>
          <li>Vuelve aquí y pulsa <b>Ya he pulsado Iniciar</b>.</li>
        </ol>
        <p class="nota">Necesitas tener Telegram instalado en el móvil.</p>
      </div>
      <div data-paso="activo" hidden>
        <p>✅ Los avisos de Telegram están <b>activados</b> en tu cuenta.</p>
        <p class="nota">Si cambias de móvil o de cuenta de Telegram, desactívalos y vuelve a activarlos.</p>
      </div>
      <p class="error" hidden></p>
      <div class="botones" style="flex-wrap:wrap">
        <button type="button" class="btn peligro" data-tg="quitar" hidden>Desactivar</button>
        <span class="espaciador"></span>
        <button type="button" class="btn secundario" data-tg="cerrar">Cerrar</button>
        <a class="btn secundario" data-tg="abrir" target="_blank" rel="noopener" style="text-decoration:none;display:inline-block">Abrir Telegram</a>
        <button type="button" class="btn primario" data-tg="vincular">Ya he pulsado Iniciar</button>
      </div>
    </form>`;
  document.body.append(dlgTg);
  const formTg = $('form', dlgTg);
  const tgBtn = n => $(`[data-tg="${n}"]`, dlgTg);

  function pintarTelegram() {
    const activo = !!estado.usuario.telegram;
    tgBtn('explica').textContent = estado.usuario.rol === 'jefe'
      ? 'Recibe un aviso en Telegram cada vez que alguien del equipo añada una reunión, cita, salida o inspección, y cuando te asignen algo.'
      : 'Recibe un aviso en Telegram cada vez que te asignen una reunión, cita, salida o inspección.';
    $('[data-paso="inactivo"]', dlgTg).hidden = activo;
    $('[data-paso="activo"]', dlgTg).hidden = !activo;
    tgBtn('quitar').hidden = !activo;
    tgBtn('abrir').hidden = tgBtn('vincular').hidden = activo;
    btnTg.textContent = 'Avisos en el móvil (Telegram)' + (activo ? ' ✓' : '');
  }

  btnTg.addEventListener('click', async () => {
    $('.menu-usuario').open = false;
    mostrarError(formTg, '');
    pintarTelegram();
    tgBtn('abrir').removeAttribute('href');
    dlgTg.showModal();
    if (!estado.usuario.telegram) {
      try {
        const r = await api('telegramEnlace');
        tgBtn('abrir').href = r.url;
      } catch (e) { mostrarError(formTg, e.message); }
    }
  });
  tgBtn('cerrar').addEventListener('click', () => dlgTg.close());
  tgBtn('vincular').addEventListener('click', async () => {
    mostrarError(formTg, '');
    const b = tgBtn('vincular');
    b.disabled = true;
    try {
      estado.usuario = await api('telegramVincular');
      guardarSesion();
      pintarTelegram();
      avisar('Avisos de Telegram activados. Te hemos enviado un mensaje de prueba.');
    } catch (e) { mostrarError(formTg, e.message); }
    finally { b.disabled = false; }
  });
  tgBtn('quitar').addEventListener('click', async () => {
    if (!confirm('¿Dejar de recibir avisos en Telegram?')) return;
    try {
      estado.usuario = await api('telegramQuitar');
      guardarSesion();
      dlgTg.close();
      avisar('Avisos de Telegram desactivados.');
    } catch (e) { mostrarError(formTg, e.message); }
  });

  document.querySelectorAll('[data-salir]').forEach(b => b.addEventListener('click', cerrarSesion));
  document.querySelectorAll('[data-cerrar]').forEach(b => b.addEventListener('click', () => b.closest('dialog').close()));
  document.addEventListener('click', (ev) => {
    const menu = $('.menu-usuario');
    if (menu.open && !menu.contains(ev.target)) menu.open = false;
  });

  // ------------------------------------------------------------ fechas
  const dos = n => String(n).padStart(2, '0');
  const aLocal = d => `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}T${dos(d.getHours())}:${dos(d.getMinutes())}`;
  const aDia = d => aLocal(d).slice(0, 10);
  function sumarDias(diaStr, n) {
    const [a, m, d] = diaStr.split('-').map(Number);
    return aDia(new Date(a, m - 1, d + n));
  }
  function sumarMinutos(local, min) {
    const [f, h] = local.split('T');
    const [a, m, d] = f.split('-').map(Number);
    const [hh, mm] = h.split(':').map(Number);
    return aLocal(new Date(a, m - 1, d, hh, mm + min));
  }

  // ------------------------------------------------------------ calendario
  function esMovil() { return window.matchMedia('(max-width: 720px)').matches; }

  // Leyenda: los iconos de cada tipo y el color de cada persona que sale en pantalla.
  function pintarLeyenda(citas) {
    const ul = $('#leyenda');
    ul.innerHTML = '';
    Object.entries(TIPOS).forEach(([nombre, t]) => {
      const li = document.createElement('li');
      li.textContent = t.ico + '\u00a0' + nombre;
      ul.append(li);
    });
    const gente = new Map();
    const yo = estado.usuario;
    if (yo) gente.set(yo.id, { nombre: 'Yo', color: yo.color });
    (citas || []).forEach(c => {
      if (!gente.has(c.usuarioId) && !c.encargo) gente.set(c.usuarioId, { nombre: nombreCorto(c.autor), color: c.color });
      (c.participantes || []).forEach(p => { if (!gente.has(p.id)) gente.set(p.id, { nombre: nombreCorto(p.nombre), color: p.color }); });
    });
    const sep = document.createElement('li');
    sep.className = 'sep-leyenda';
    ul.append(sep);
    gente.forEach(g => {
      if (!g.color) return;
      const li = document.createElement('li');
      li.innerHTML = '<i></i>';
      li.querySelector('i').style.background = g.color;
      li.append(g.nombre);
      ul.append(li);
    });
  }

  const nombreCorto = n => String(n || '').split(' ')[0];

  function aEvento(c) {
    const ajena = !c.propia;
    const color = c.color || (TIPOS[c.tipo] || TIPOS['Reunión']).color;
    const ico = (TIPOS[c.tipo] || {}).ico || '';
    const yo = estado.usuario.id;
    const otros = (c.participantes || []).filter(p => p.id !== yo).map(p => nombreCorto(p.nombre));
    let prefijo = '';
    if (ajena) prefijo = nombreCorto(c.autor) + ' · ';
    else if (c.asignada && otros.length) prefijo = (c.encargo ? 'Encargo → ' : 'Con ') + otros.join(', ') + ' · ';
    return {
      id: c.id,
      title: (ico ? ico + '\u00a0' : '') + prefijo + c.titulo,
      start: c.inicio,
      end: c.todoElDia ? sumarDias(c.fin, 1) : c.fin,
      allDay: c.todoElDia,
      // Un encargo (el jefe no asiste) se pinta en blanco con borde de color.
      backgroundColor: c.encargo ? '#ffffff' : color,
      borderColor: color,
      textColor: c.encargo ? color : '#fff',
      editable: c.editable,
      classNames: ajena ? ['evento-ajeno'] : [],
      extendedProps: { cita: c }
    };
  }

  function iniciarCalendario() {
    if (estado.calendario) estado.calendario.destroy();
    const movil = esMovil();
    const cal = new FullCalendar.Calendar($('#calendario'), {
      locale: 'es',
      firstDay: 1,
      initialView: movil ? 'listWeek' : 'timeGridWeek',
      headerToolbar: movil
        ? { left: 'prev,next', center: 'title', right: 'today' }
        : { left: 'prev,next today', center: 'title', right: 'dayGridMonth,timeGridWeek,timeGridDay,listWeek' },
      footerToolbar: movil ? { center: 'dayGridMonth,timeGridDay,listWeek' } : undefined,
      buttonText: { today: 'Hoy', month: 'Mes', week: 'Semana', day: 'Día', list: 'Lista' },
      height: 'auto',
      slotMinTime: '07:00:00',
      slotMaxTime: '21:00:00',
      scrollTime: '08:00:00',
      allDayText: 'Todo el día',
      noEventsText: 'No hay citas en estas fechas',
      nowIndicator: true,
      businessHours: { daysOfWeek: [1, 2, 3, 4, 5], startTime: '08:00', endTime: '15:00' },
      dayMaxEvents: true,
      selectable: true,
      selectMirror: true,
      selectLongPressDelay: 350,
      eventLongPressDelay: 500,
      select: (info) => {
        cal.unselect();
        if (info.allDay) abrirCita(null, { todoElDia: true, inicio: aDia(info.start), fin: sumarDias(aDia(info.end), -1) });
        else abrirCita(null, { inicio: aLocal(info.start), fin: aLocal(info.end) });
      },
      eventClick: (info) => abrirCita(info.event.extendedProps.cita),
      eventDrop: moverCita,
      eventResize: moverCita,
      events: async (info, ok, mal) => {
        try {
          const citas = await api('listarCitas', { desde: aLocal(info.start), hasta: aLocal(info.end) });
          const vistas = citas.filter(c => !estado.filtroPersona || c.usuarioId === estado.filtroPersona ||
            (c.participantes || []).some(p => p.id === estado.filtroPersona));
          pintarLeyenda(vistas);
          ok(vistas.map(aEvento));
        } catch (e) {
          if (e.codigo !== 401) avisar(e.message, true);
          mal(e);
        }
      }
    });
    cal.render();
    estado.calendario = cal;
  }

  async function moverCita(info) {
    const c = info.event.extendedProps.cita;
    const ev = info.event;
    const datos = Object.assign({}, c, { asignados: (c.participantes || []).map(p => p.id) });
    if (c.todoElDia) {
      datos.inicio = aDia(ev.start);
      datos.fin = ev.end ? sumarDias(aDia(ev.end), -1) : datos.inicio;
    } else {
      datos.inicio = aLocal(ev.start);
      datos.fin = ev.end ? aLocal(ev.end) : sumarMinutos(datos.inicio, 60);
    }
    try {
      const r = await api('editarCita', { id: c.id, cita: datos });
      avisar('Cita movida.' + textoAvisados(r.avisados));
      estado.calendario.refetchEvents();
    } catch (e) {
      info.revert();
      avisar(e.message, true);
    }
  }

  // ------------------------------------------------------------ diálogo de cita
  (function montarTipos() {
    const fs = $('#tipos-cita');
    Object.entries(TIPOS).forEach(([nombre, t]) => {
      const lab = document.createElement('label');
      lab.innerHTML = '<input type="radio" name="tipo" required><span><i></i></span>';
      const input = lab.querySelector('input');
      input.value = nombre;
      const span = lab.querySelector('span');
      span.style.setProperty('--c', t.color);
      span.querySelector('i').remove();
      span.append(t.ico + '\u00a0' + nombre);
      if (t.soloJefe) lab.dataset.soloJefe = '1';
      fs.append(lab);
      // Vacaciones: siempre días completos. Ambos tipos personales: título opcional.
      input.addEventListener('change', () => {
        if (nombre === 'Vacaciones' && !formCita.todoElDia.checked) {
          formCita.todoElDia.checked = true;
          ajustarCamposFecha(true);
        }
        ajustarTitulo();
      });
    });
  })();

  const formCita = $('#form-cita');

  function ajustarTitulo() {
    const t = formCita.querySelector('[name=tipo]:checked');
    const personal = !!(t && TIPOS[t.value].personal);
    formCita.titulo.required = !personal;
    formCita.titulo.placeholder = personal ? 'Opcional (p. ej.: Semana Santa)' : 'Ej.: Inspección obra C/ Larga';
  }

  // Participantes: el jefe elige quién va (él incluido o no).
  const fsPart = document.createElement('fieldset');
  fsPart.className = 'tipos';
  fsPart.id = 'participantes-cita';
  fsPart.hidden = true;
  fsPart.innerHTML = '<legend>Participantes</legend>';
  const notaPart = document.createElement('p');
  notaPart.className = 'nota';
  notaPart.hidden = true;
  notaPart.textContent = 'Cada persona marcada recibe un correo. Desmarca «Yo» si es un encargo y no vas a asistir.';
  const infoPart = document.createElement('p');
  infoPart.className = 'autor-cita';
  infoPart.hidden = true;
  $('#tipos-cita').after(fsPart, notaPart, infoPart);

  function pintarParticipantes(marcados, editable) {
    fsPart.querySelectorAll('label').forEach(l => l.remove());
    const yo = estado.usuario;
    const lista = estado.usuarios.filter(u => u.activo || marcados.includes(u.id))
      .sort((a, b) => (a.id === yo.id ? -1 : b.id === yo.id ? 1 : a.nombre.localeCompare(b.nombre, 'es')));
    if (!lista.some(u => u.id === yo.id)) lista.unshift(yo);
    lista.forEach(u => {
      const lab = document.createElement('label');
      lab.innerHTML = '<input type="checkbox" name="asignado"><span></span>';
      const inp = lab.querySelector('input');
      inp.value = u.id;
      inp.checked = marcados.includes(u.id);
      inp.disabled = !editable;
      const span = lab.querySelector('span');
      span.style.setProperty('--c', u.color || '#1F3670');
      span.textContent = u.id === yo.id ? 'Yo' : u.nombre;
      fsPart.append(lab);
    });
  }

  function textoAvisados(n) {
    return n ? ' Se ha avisado por correo a ' + n + (n === 1 ? ' persona.' : ' personas.') : '';
  }

  function ajustarCamposFecha(todoElDia) {
    ['inicio', 'fin'].forEach(n => {
      const inp = formCita[n];
      const valor = inp.value;
      inp.type = todoElDia ? 'date' : 'datetime-local';
      if (valor) inp.value = todoElDia ? valor.slice(0, 10) : (valor.length === 10 ? valor + (n === 'inicio' ? 'T09:00' : 'T10:00') : valor);
    });
  }

  formCita.todoElDia.addEventListener('change', () => ajustarCamposFecha(formCita.todoElDia.checked));

  formCita.inicio.addEventListener('change', () => {
    // Si el fin queda antes del inicio, lo mueve manteniendo una hora (o el mismo día).
    const ini = formCita.inicio.value, fin = formCita.fin.value;
    if (!ini) return;
    if (formCita.todoElDia.checked) { if (!fin || fin < ini) formCita.fin.value = ini; }
    else if (!fin || fin <= ini) formCita.fin.value = sumarMinutos(ini, 60);
  });

  function abrirCita(cita, nueva) {
    estado.citaAbierta = cita;
    formCita.reset();
    mostrarError(formCita, '');
    const editable = !cita || cita.editable;
    const d = cita || Object.assign({ titulo: '', tipo: '', ubicacion: '', descripcion: '', todoElDia: false }, nueva);
    if (!cita && !d.inicio) {
      const ahora = new Date();
      ahora.setMinutes(0, 0, 0);
      ahora.setHours(ahora.getHours() + 1);
      d.inicio = aLocal(ahora);
      d.fin = sumarMinutos(d.inicio, 60);
    }
    formCita.titulo.value = d.titulo;
    formCita.todoElDia.checked = !!d.todoElDia;
    formCita.inicio.type = formCita.fin.type = d.todoElDia ? 'date' : 'datetime-local';
    formCita.inicio.value = d.inicio;
    formCita.fin.value = d.fin;
    formCita.ubicacion.value = d.ubicacion || '';
    formCita.descripcion.value = d.descripcion || '';
    formCita.querySelectorAll('[name=tipo]').forEach(r => { r.checked = r.value === d.tipo; });
    if (cita && cita.titulo === cita.tipo && TIPOS[cita.tipo] && TIPOS[cita.tipo].personal) formCita.titulo.value = '';
    ajustarTitulo();

    $('#titulo-dlg-cita').textContent = !cita ? 'Nueva cita' : editable ? 'Editar cita' : 'Detalle de la cita';
    const autor = $('#autor-cita');
    autor.hidden = !cita || cita.propia;
    if (cita && !cita.propia) autor.textContent = 'De ' + cita.autor;
    formCita.querySelectorAll('input, textarea').forEach(el => { el.disabled = !editable; });

    const esJefe = estado.usuario.rol === 'jefe';
    const marcados = cita ? (cita.participantes || []).map(p => p.id) : [estado.usuario.id];
    fsPart.hidden = notaPart.hidden = !esJefe;
    // «Tarea» solo la ve el jefe al crear (los demás la ven si se la abren ya asignada).
    formCita.querySelectorAll('[data-solo-jefe]').forEach(l => { l.hidden = !esJefe && !(cita && cita.tipo === l.querySelector('input').value); });
    if (esJefe) pintarParticipantes(marcados, editable);
    const asignadaPorOtro = cita && cita.asignada && !cita.propia;
    infoPart.hidden = esJefe || !cita || !cita.asignada;
    if (!infoPart.hidden) {
      infoPart.textContent = (asignadaPorOtro ? 'Asignada por ' + cita.autor + ' · ' : '') +
        'Participantes: ' + cita.participantes.map(p => p.id === estado.usuario.id ? 'tú' : p.nombre).join(', ');
    }
    if (asignadaPorOtro) autor.hidden = true;
    $('#btn-guardar').hidden = !editable;
    $('#btn-borrar').hidden = !cita || !editable;
    $('[data-cerrar]', formCita).textContent = editable ? 'Cancelar' : 'Cerrar';
    $('#dlg-cita').showModal();
    if (!cita) setTimeout(() => formCita.titulo.focus(), 30);
  }

  formCita.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    mostrarError(formCita, '');
    const tipo = formCita.querySelector('[name=tipo]:checked');
    if (!tipo) { mostrarError(formCita, 'Elige el tipo.'); return; }
    const cita = {
      titulo: formCita.titulo.value,
      tipo: tipo.value,
      todoElDia: formCita.todoElDia.checked,
      inicio: formCita.inicio.value,
      fin: formCita.fin.value,
      ubicacion: formCita.ubicacion.value,
      descripcion: formCita.descripcion.value
    };
    if (estado.usuario.rol === 'jefe') {
      cita.asignados = [...fsPart.querySelectorAll('[name=asignado]:checked')].map(i => i.value);
      if (!cita.asignados.length) { mostrarError(formCita, 'Marca al menos un participante.'); return; }
    }
    const boton = $('#btn-guardar');
    boton.disabled = true;
    try {
      if (estado.citaAbierta) {
        const r = await api('editarCita', { id: estado.citaAbierta.id, cita });
        avisar('Cita guardada.' + textoAvisados(r.avisados));
      } else {
        const r = await api('crearCita', { cita });
        avisar(r.aviso === 'enviado' ? 'Cita añadida. Se ha avisado al jefe por correo.'
          : r.aviso === 'error' ? 'Cita añadida, pero no se pudo enviar el correo al jefe.'
          : 'Cita añadida.' + textoAvisados(r.avisados));
      }
      $('#dlg-cita').close();
      estado.calendario.refetchEvents();
    } catch (e) {
      mostrarError(formCita, e.message);
    } finally {
      boton.disabled = false;
    }
  });

  $('#btn-borrar').addEventListener('click', async () => {
    const c = estado.citaAbierta;
    if (!c || !confirm('¿Borrar «' + c.titulo + '»? No se puede deshacer.')) return;
    try {
      const r = await api('borrarCita', { id: c.id });
      $('#dlg-cita').close();
      avisar('Cita borrada.' + textoAvisados(r.avisados));
      estado.calendario.refetchEvents();
    } catch (e) {
      mostrarError(formCita, e.message);
    }
  });

  $('#btn-nueva').addEventListener('click', () => abrirCita(null));

  // ------------------------------------------------------------ filtro del jefe
  async function cargarPersonas() {
    try {
      estado.usuarios = await api('listarUsuarios');
      const sel = $('#sel-persona');
      const actual = sel.value;
      sel.innerHTML = '<option value="">Todo el equipo</option>';
      estado.usuarios.filter(u => u.activo).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')).forEach(u => {
        const o = document.createElement('option');
        o.value = u.id;
        o.textContent = u.id === estado.usuario.id ? u.nombre + ' (yo)' : u.nombre;
        sel.append(o);
      });
      sel.value = actual;
    } catch (e) { /* el aviso ya se muestra */ }
  }

  $('#sel-persona').addEventListener('change', (ev) => {
    estado.filtroPersona = ev.target.value;
    estado.calendario.refetchEvents();
  });

  // ------------------------------------------------------------ usuarios
  $('#btn-usuarios').addEventListener('click', async () => {
    const f = $('#form-usuario');
    f.reset();
    mostrarError(f, '');
    $('#dlg-usuarios').showModal();
    await pintarUsuarios();
  });

  async function pintarUsuarios() {
    const tbody = $('#lista-usuarios');
    try {
      estado.usuarios = await api('listarUsuarios');
    } catch (e) {
      mostrarError($('#form-usuario'), e.message);
      return;
    }
    tbody.innerHTML = '';
    estado.usuarios.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')).forEach(u => {
      const tr = document.createElement('tr');
      if (!u.activo) tr.className = 'inactivo';
      const yo = u.id === estado.usuario.id;
      tr.innerHTML = '<td><input type="color" class="color-usuario" title="Color en el calendario"></td><td></td><td></td><td><select></select></td><td><span class="etiqueta"></span></td>' +
        '<td><button class="btn secundario mini" data-a="clave">Nueva contraseña</button> <button class="btn mini" data-a="activo"></button></td>';
      tr.children[1].textContent = u.nombre + (yo ? ' (yo)' : '');
      tr.children[2].textContent = u.email;
      const col = tr.querySelector('.color-usuario');
      col.value = (u.color || '#7F7F7F').toLowerCase();
      col.addEventListener('change', async () => {
        try {
          await api('editarUsuario', { id: u.id, usuario: { color: col.value } });
          avisar('Color de ' + u.nombre + ' actualizado.');
          if (yo) estado.usuario.color = col.value;
          estado.calendario.refetchEvents();
        } catch (e) { avisar(e.message, true); }
        pintarUsuarios();
      });
      const sel = tr.querySelector('select');
      Object.entries(ROLES).forEach(([v, t]) => { const o = new Option(t, v); sel.append(o); });
      sel.value = u.rol;
      sel.disabled = yo;
      const et = tr.querySelector('.etiqueta');
      if (!u.activo) { et.textContent = 'Desactivado'; et.classList.add('off'); }
      else if (u.debeCambiar) { et.textContent = 'Pendiente de entrar'; et.classList.add('pend'); }
      else et.textContent = 'Activo';
      const bAct = tr.querySelector('[data-a=activo]');
      bAct.textContent = u.activo ? 'Desactivar' : 'Activar';
      bAct.classList.add(u.activo ? 'peligro' : 'secundario');
      bAct.hidden = yo;

      sel.addEventListener('change', async () => {
        try { await api('editarUsuario', { id: u.id, usuario: { rol: sel.value } }); avisar('Rol actualizado.'); }
        catch (e) { avisar(e.message, true); }
        pintarUsuarios();
      });
      bAct.addEventListener('click', async () => {
        if (u.activo && !confirm('¿Desactivar a ' + u.nombre + '? No podrá entrar, pero sus citas se conservan.')) return;
        try { await api('editarUsuario', { id: u.id, usuario: { activo: !u.activo } }); }
        catch (e) { avisar(e.message, true); }
        pintarUsuarios();
      });
      tr.querySelector('[data-a=clave]').addEventListener('click', async () => {
        if (!confirm('¿Generar una contraseña temporal nueva para ' + u.nombre + '? La actual dejará de funcionar.')) return;
        try {
          const r = await api('restablecerClave', { id: u.id });
          mostrarClave(u, r);
          pintarUsuarios();
        } catch (e) { avisar(e.message, true); }
      });
      tbody.append(tr);
    });
    if (estado.usuario.rol === 'jefe') cargarPersonas();
  }

  function mostrarClave(u, r) {
    $('#texto-clave').textContent = r.correoEnviado
      ? 'Se ha enviado por correo a ' + u.email + '. Por si no le llega, esta es la contraseña temporal de ' + u.nombre + ':'
      : 'No se pudo enviar el correo. Pásale esta contraseña temporal a ' + u.nombre + ' (' + u.email + '):';
    $('#valor-clave').textContent = r.claveTemporal;
    $('#dlg-clave').showModal();
  }

  // La lista de roles del alta sale de ROLES (así no hay que tocar index.html).
  (function () {
    const sel = $('#form-usuario [name=rol]');
    sel.innerHTML = '';
    Object.entries(ROLES).forEach(([v, t]) => sel.append(new Option(t, v)));
    sel.value = 'tecnico';
  })();

  $('#form-usuario').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.target;
    mostrarError(f, '');
    try {
      const r = await api('crearUsuario', { usuario: { nombre: f.nombre.value, email: f.email.value, rol: f.rol.value } });
      f.reset();
      await pintarUsuarios();
      mostrarClave(r.usuario, r);
    } catch (e) {
      mostrarError(f, e.message);
    }
  });

  // ------------------------------------------------------------ arranque
  pintarLeyenda();

  // Columna de color en la tabla de usuarios y pequeños estilos (sin tocar index.html ni styles.css).
  $('.tabla-usuarios thead tr').insertAdjacentHTML('afterbegin', '<th>Color</th>');
  document.head.insertAdjacentHTML('beforeend', '<style>' +
    '.leyenda .sep-leyenda{width:1px;height:14px;background:#cfd5e1;margin:0 2px}' +
    '.color-usuario{width:34px;height:26px;padding:0;border:1px solid #d9dde6;border-radius:6px;background:none;cursor:pointer}' +
    '</style>');
  (async function arrancar() {
    if (typeof FullCalendar === 'undefined') {
      document.body.innerHTML = '<p style="padding:24px;font-family:sans-serif">No se pudo cargar el calendario. Revisa la conexión a internet y recarga la página.</p>';
      return;
    }
    let guardada = null;
    try { guardada = JSON.parse(localStorage.getItem(CLAVE_SESION)); } catch (e) { /* nada */ }
    if (!guardada || !guardada.token) { mostrarPantalla('login'); return; }
    estado.token = guardada.token;
    estado.usuario = guardada.usuario;
    try {
      estado.usuario = await api('yo');
      guardarSesion();
      entrarEnApp();
    } catch (e) {
      if (e.codigo !== 401) { mostrarPantalla('login'); mostrarError($('#form-login'), e.message); }
    }
  })();
})();
