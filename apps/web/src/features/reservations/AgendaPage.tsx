/**
 * @fileoverview Agenda del servicio: tablero del día agrupado por zona/área.
 *
 * Cada local configura sus propias zonas en `resourcesConfig` (Terraza, Salón, Barra...).
 * Esta vista lee ese catálogo tal cual está
 * configurado y ubica las reservas del día en columnas por zona, ordenadas por hora.
 * Si el formulario no define zonas, todo cae en una única columna "General".
 */

import { useEmpresaActiva } from '../../shared/empresa-activa';
import { ConfirmarAccion } from '../../shared/ConfirmarAccion';
import { Fragment, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router-dom';
import { api } from '../../core/api';
import { useAuth } from '../../core/auth';
import { LoadingSpinner } from '../../shared/LoadingSpinner';
import { QueryErrorState } from '../../shared/QueryErrorState';
import { ForbiddenState } from '../../shared/ForbiddenState';
import { isForbiddenError } from '../../core/api';
import { EmptyState } from '../../shared/EmptyState';
import { origenDeSolicitud, respuestasDestacadas, respuestasLegibles } from './answer-labels';
import { TEXTO_PROTEGIDO, contactoDe, telefonoDe } from './datos-protegidos';
import { localInputToUtc, utcToLocalInput } from './local-time';

/** Ahora, en el formato de un campo `datetime-local` con la hora de este navegador. */
function ahoraEnInputLocal(): string {
  const ahora = new Date();
  return new Date(ahora.getTime() - ahora.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}
import { Modal } from '../../shared/Modal';
import { AjustesDelDia } from './AjustesDelDia';
import { FichaDeReserva } from './FichaDeReserva';
import { NOMBRE_DE_CATEGORIA, esperandoDesde, tonoDeEspera, whatsappDeSolicitud } from './solicitudes-de-grupo';
import { CYCLE_COLORS, RESERVATION_STATUS_OPTIONS, findStatusOption } from '../../shared/status-palette';
import type { Reservation, ReservationForm, GroupRequest } from './types';
import { localDateBoundsUtc } from './local-time';
import './AgendaPage.css';
import { useAutoSeleccionUnica } from './use-auto-seleccion';
import { empresasConServicio } from '../../shared/empresas-con-servicio';

interface Client { id: string; name: string }
/** Página de reservas. `data` es el nombre con que responden todas las listas del sistema. */
interface ReservationPage { data: Reservation[]; total: number; page: number; pageSize: number; pages: number }


const GENERAL_ZONE_ID = '__general__';
const NO_SHOW_STATUSES = new Set(['no_show']);
const EMPTY_RESERVATIONS: Reservation[] = [];

/** Fecha en formato `YYYY-MM-DD` a partir de un `Date` local. */
function dateKey(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function shiftDate(key: string, days: number): string {
  const [year, month, day] = key.split('-').map(Number);
  const next = new Date(year, month - 1, day + days);
  return dateKey(next);
}

function formatDateLabel(key: string): string {
  const [year, month, day] = key.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  const label = date.toLocaleDateString('es-CL', { weekday: 'long', day: 'numeric', month: 'long' });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

export function AgendaPage() {
  const { user } = useAuth();
  const clientMode = user?.role === 'client';
  const [searchParams] = useSearchParams();
  // La fecha puede venir del calendario de disponibilidad; si no, es hoy.
  const [dateFilter, setDateFilter] = useState(() => searchParams.get('date') || dateKey(new Date()));
  /*
    La empresa sobre la que se trabaja, no la de la sesión.
    Quien atiende más de una la elige una vez y todas las pantallas la respetan; con la de la
    sesión, elegir un local en el CRM dejaba esta pantalla mostrando el otro.
  */
  const empresaActiva = useEmpresaActiva();
  // La dirección manda —`?clientId=` es un enlace directo desde la ficha de una cuenta— y sin
  // ella se parte de la empresa que el marco tiene elegida, no de «todas».
  const [clientId, setClientId] = useState(() => clientMode ? empresaActiva.clientId : searchParams.get('clientId') ?? empresaActiva.clientId);
  useEffect(() => {
    if (clientMode && empresaActiva.clientId && empresaActiva.clientId !== clientId) setClientId(empresaActiva.clientId);
  }, [clientMode, empresaActiva.clientId, clientId]);
  // La entrada desde el centro del local debe abrir ese local, no el primero de otra lista.
  const [formId, setFormId] = useState(searchParams.get('formId') ?? '');
  const [ajustesAbiertos, setAjustesAbiertos] = useState(false);
  const [mobileZone, setMobileZone] = useState<string>('');
  const [blockOpen, setBlockOpen] = useState(false);
  const [blockReason, setBlockReason] = useState('Evento privado');
  const [blockStart, setBlockStart] = useState('');
  const [blockEnd, setBlockEnd] = useState('');
  const [quoteRequest, setQuoteRequest] = useState<GroupRequest | null>(null);
  const [quote, setQuote] = useState({ amount: '', message: '', expiresAt: '' });

  const { data: clientsResp, isLoading: loadingClients, error: clientsError, refetch: refetchClients } = useQuery<{ data: Client[] }>({
    queryKey: ['clients'],
    queryFn: () => api.get('/clients'), enabled: !clientMode,
  });
  const clients = clientMode ? [{ id: clientId, name: 'Mi empresa' }] : Array.isArray(clientsResp?.data) ? empresasConServicio(clientsResp!.data, 'reservations') : [];
  useAutoSeleccionUnica(clients, clientId, setClientId);

  const { data: formsArray = [], isLoading: loadingForms } = useQuery<ReservationForm[]>({
    queryKey: ['reservation-forms', clientId],
    queryFn: () => api.get(`/reservations/forms${clientId ? `?clientId=${encodeURIComponent(clientId)}` : ''}`),
    enabled: Boolean(clientId),
  });
  const forms = Array.isArray(formsArray) ? formsArray : [];
  // Con varios locales no se fija el primero en silencio: se elige uno. Con uno solo no hay nada que elegir.
  const activeForm = forms.find((form) => form.id === formId) ?? (forms.length === 1 ? forms[0] : undefined);
  const effectiveFormId = formId || activeForm?.id || '';

  const dayRange = useMemo(
    () => activeForm ? localDateBoundsUtc(dateFilter, activeForm.timezone) : { from: '', to: '' },
    [activeForm, dateFilter],
  );
  const {
    data: reservationPage,
    isLoading: loadingReservations,
    isFetching: fetchingReservations,
    error: reservationsError,
    refetch: refetchReservations,
  } = useQuery<ReservationPage>({
    queryKey: ['agenda-reservations', clientId, effectiveFormId, dateFilter],
    queryFn: () => api.get(`/reservations?${new URLSearchParams({ clientId, formId: effectiveFormId, ...dayRange, pageSize: '100' })}`),
    // Sin `activeForm` no hay zona horaria con la que calcular el rango del dia, y la
    // consulta viajaria con `from` y `to` vacios.
    enabled: Boolean(clientId && effectiveFormId && activeForm),
  });
  const reservations = Array.isArray(reservationPage?.data) ? reservationPage.data : EMPTY_RESERVATIONS;
  /** El total del día lo cuenta el servidor: la página trae a lo más 100 filas. */
  const totalDelDia = reservationPage?.total ?? reservations.length;
  const { data: noShowPage } = useQuery<ReservationPage>({
    queryKey: ['agenda-no-shows', clientId, effectiveFormId, dateFilter],
    queryFn: () => api.get(`/reservations?${new URLSearchParams({ clientId, formId: effectiveFormId, ...dayRange, status: 'no_show', pageSize: '1' })}`),
    enabled: Boolean(clientId && effectiveFormId && activeForm),
  });
  /*
   * Las canceladas se cuentan aparte, con el mismo truco que los no-shows: una página de tamaño
   * uno de la que sólo se lee `total`.
   *
   * La ocupación se calculaba restando sobre las cien filas que trae la página, así que un día de
   * ciento veinte daba un porcentaje menor del real justo cuando el local está más lleno, que es
   * cuando se mira.
   */
  const { data: canceladasCliente } = useQuery<ReservationPage>({
    queryKey: ['agenda-canceladas-cliente', clientId, effectiveFormId, dateFilter],
    queryFn: () => api.get(`/reservations?${new URLSearchParams({ clientId, formId: effectiveFormId, ...dayRange, status: 'cancelled_client', pageSize: '1' })}`),
    enabled: Boolean(clientId && effectiveFormId && activeForm),
  });
  const { data: canceladasLocal } = useQuery<ReservationPage>({
    queryKey: ['agenda-canceladas-local', clientId, effectiveFormId, dateFilter],
    queryFn: () => api.get(`/reservations?${new URLSearchParams({ clientId, formId: effectiveFormId, ...dayRange, status: 'cancelled_business', pageSize: '1' })}`),
    enabled: Boolean(clientId && effectiveFormId && activeForm),
  });
  const { data: groupRequests = [], refetch: refetchGroupRequests } = useQuery<GroupRequest[]>({
    queryKey: ['reservation-group-requests', effectiveFormId], queryFn: () => api.get(`/reservations/forms/${effectiveFormId}/group-requests`), enabled: Boolean(effectiveFormId),
  });
  const qc = useQueryClient();
  const closeDay = useMutation({
    mutationFn: () => api.post('/reservations/close-day', { formId: effectiveFormId, date: dateFilter, reason: 'Cierre de turno por excepción' }),
    onSuccess: () => void refetchReservations(),
  });
  const createBlock = useMutation({
    mutationFn: () => api.post(`/reservations/forms/${effectiveFormId}/blocks`, { startsAt: new Date(blockStart).toISOString(), endsAt: new Date(blockEnd).toISOString(), reason: blockReason.trim() }),
    onSuccess: () => { setBlockOpen(false); void refetchReservations(); },
  });
  /**
   * Pausar es una decision del turno —se rompio un equipo, falto personal—, no un ajuste de
   * configuracion. Vive aqui para no obligar a salir de la operacion del dia a buscarla.
   */
  const [pausaOpen, setPausaOpen] = useState(false);
  const [pausaHasta, setPausaHasta] = useState('');
  const pausarReservas = useMutation({
    mutationFn: (hasta: string) => api.patch<ReservationForm>(`/reservations/forms/${effectiveFormId}/pause`, {
      until: hasta ? localInputToUtc(hasta, activeForm?.timezone || 'America/Santiago') : '',
    }),
    onSuccess: (next) => { setPausaOpen(false); qc.setQueryData(['reservation-form', effectiveFormId], next); void qc.invalidateQueries({ queryKey: ['agenda-forms'] }); },
  });
  /**
   * Detalle del turno, abierto desde la propia tarjeta.
   *
   * Antes el clic sacaba de la agenda al listado filtrado por codigo y obligaba a un segundo
   * clic para ver una alergia o marcar asistencia. Las decisiones del servicio se toman aqui.
   */
  const [detalle, setDetalle] = useState<Reservation | null>(null);
  const [confirmaCancelar, setConfirmaCancelar] = useState(false);
  const [confirmaCierre, setConfirmaCierre] = useState(false);
  // Solo con varias empresas: con una no hay otra sobre la que equivocarse.
  const empresaParaConfirmar = empresaActiva.varias ? empresaActiva.nombre : undefined;
  const [motivoCancelacion, setMotivoCancelacion] = useState('');
  const actualizarReserva = useMutation({
    mutationFn: ({ id, body }: { id: string; body: { status?: string; cancellationReason?: string } }) => api.patch<Reservation>(`/reservations/${id}`, body),
    onSuccess: (actualizada) => { setDetalle(null); setMotivoCancelacion(''); void refetchReservations(); qc.setQueryData(['reservation-detail', actualizada.id], actualizada); },
  });
  const updateGroupRequest = useMutation({ mutationFn: ({ id, body }: { id: string; body: Record<string, unknown> }) => api.patch(`/reservations/group-requests/${id}`, body), onSuccess: () => { setQuoteRequest(null); void refetchGroupRequests(); } });

  /**
   * Columnas del tablero: las zonas configuradas mas, si hace falta, una para las reservas que
   * no tienen ninguna.
   *
   * Una reserva sin zona —tomada antes de configurarlas, o sin elegirla— se agrupaba bajo una
   * clave que el render no recorria, asi que desaparecia del tablero mientras el contador del
   * dia seguia incluyendola.
   */
  const zones = useMemo(() => {
    const configured = activeForm?.resourcesConfig ?? [];
    if (configured.length === 0) return [{ id: GENERAL_ZONE_ID, name: 'General' }];
    const conocidas = new Set(configured.map((zone) => zone.id));
    const haySinZona = reservations.some((reservation) => !reservation.resourceId || !conocidas.has(reservation.resourceId));
    const columnas = configured.map((zone) => ({ id: zone.id, name: zone.name }));
    return haySinZona ? [...columnas, { id: GENERAL_ZONE_ID, name: 'Sin zona asignada' }] : columnas;
  }, [activeForm, reservations]);

  const reservationsByZone = useMemo(() => {
    const map = new Map<string, Reservation[]>();
    zones.forEach((zone) => map.set(zone.id, []));
    reservations.forEach((reservation) => {
      const zoneId = (reservation as Reservation & { resourceId?: string }).resourceId;
      const key = zoneId && map.has(zoneId) ? zoneId : GENERAL_ZONE_ID;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(reservation);
    });
    map.forEach((list) => list.sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime()));
    return map;
  }, [reservations, zones]);

  const summary = useMemo(() => {
    const total = totalDelDia;
    const noShows = noShowPage?.total ?? reservations.filter((reservation) => NO_SHOW_STATUSES.has(reservation.status)).length;
    const canceladas = (canceladasCliente?.total ?? 0) + (canceladasLocal?.total ?? 0);
    const occupied = Math.max(total - canceladas, 0);
    const capacity = activeForm?.dailyCapacity || 0;
    const occupancyPct = capacity > 0 ? Math.round((occupied / capacity) * 100) : null;
    return { total, noShows, occupancyPct };
  }, [reservations, activeForm, totalDelDia, noShowPage, canceladasCliente, canceladasLocal]);

  const isLoading = (!clientMode && loadingClients) || (Boolean(clientId) && loadingForms);
  if (isLoading) return <LoadingSpinner text="Preparando la agenda del servicio..." />;
  if (!clientMode && clientsError) return isForbiddenError(clientsError) ? <ForbiddenState /> : <QueryErrorState title="No pudimos abrir la agenda" message={clientsError.message} error={clientsError} onRetry={() => void refetchClients()} />;


  return <div className="page agenda-page">
    <div className="agenda-head">
      <div>
        <span className="page-eyebrow">OPERACIÓN DIARIA</span>
        <h1>Agenda del servicio</h1>
        <p className="page-subtitle">Vista del día agrupada por zona, según cómo está configurado el local.</p>
      </div>
      {/* Bajar el cupo o apagar una zona se decide mirando la agenda, no dentro del constructor. */}
      {activeForm && <button type="button" className="btn btn-outline btn-sm" onClick={() => setAjustesAbiertos(true)}>Ajustes del día</button>}
    </div>

    {activeForm && <AjustesDelDia abierto={ajustesAbiertos} onCerrar={() => setAjustesAbiertos(false)} local={activeForm} base={clientMode ? '/portal/reservations' : '/reservations'} />}

    <div className="agenda-controls">
      {!clientMode && <select className="input" aria-label="Empresa" value={clientId} onChange={(event) => { setClientId(event.target.value); setFormId(''); empresaActiva.elegir(event.target.value); }}>
        <option value="">Selecciona una empresa</option>
        {clients.map((client) => <option key={client.id} value={client.id}>{client.name}</option>)}
      </select>}
      <select className="input" aria-label="Página de reserva" value={effectiveFormId} disabled={!clientId || forms.length === 0} onChange={(event) => setFormId(event.target.value)}>
        {!clientId
          ? <option value="">Primero elige una empresa</option>
          : forms.length === 0
          ? <option value="">Sin páginas de reserva configuradas</option>
          : <>{!activeForm && <option value="">Elige una página de reserva</option>}{forms.map((form) => <option key={form.id} value={form.id}>{form.name}</option>)}</>}
      </select>
      <div className="agenda-date-nav">
        <button type="button" className="btn btn-outline btn-sm" aria-label="Día anterior" onClick={() => setDateFilter((current) => shiftDate(current, -1))}>‹</button>
        <button type="button" className="btn btn-outline btn-sm" onClick={() => setDateFilter(dateKey(new Date()))}>Hoy</button>
        <button type="button" className="btn btn-outline btn-sm" aria-label="Día siguiente" onClick={() => setDateFilter((current) => shiftDate(current, 1))}>›</button>
        <input className="input" type="date" aria-label="Elegir fecha" value={dateFilter} onChange={(event) => setDateFilter(event.target.value || dateKey(new Date()))} />
      </div>
      <strong className="agenda-date-label">{formatDateLabel(dateFilter)}</strong>
      <button type="button" className="btn btn-outline btn-sm" disabled={!effectiveFormId} onClick={() => { setBlockStart(`${dateFilter}T13:00`); setBlockEnd(`${dateFilter}T23:00`); setBlockOpen(true); }}>Bloquear por evento</button>
      {!clientMode && <button type="button" className="btn btn-outline btn-sm" disabled={!effectiveFormId || closeDay.isPending || new Date(`${dateFilter}T23:59:59`) > new Date()} onClick={() => setConfirmaCierre(true)}>{closeDay.isPending ? 'Cerrando...' : 'Cerrar turno'}</button>}
      {!clientMode && <button type="button" className="btn btn-outline btn-sm" disabled={!effectiveFormId} onClick={() => { setPausaHasta(utcToLocalInput(activeForm?.designConfig?.bookingPausedUntil, activeForm?.timezone || 'America/Santiago')); setPausaOpen(true); }}>{activeForm?.designConfig?.bookingPausedUntil ? 'Reservas pausadas' : 'Pausar reservas'}</button>}
    </div>

    {!clientId
      ? <EmptyState icon="calendar" title="Elige una empresa" description="Selecciona una empresa y su página de reserva para ver la agenda del día." />
      : forms.length === 0 && !loadingForms
        // Cada uno lee lo que puede hacer: el equipo crea las páginas; el restaurante no puede
        // (el servidor no admite su cargo en `POST /reservations/forms`), así que se le dice quién.
        ? clientMode
          ? <EmptyState icon="calendar" title="Todavía no tienes páginas de reserva" description="Las crea el equipo de Espartanos. Cuando publiquen la primera, aquí verás la agenda del día." />
          : <EmptyState icon="calendar" title="Esta empresa todavía no tiene páginas de reserva" description="Crea la primera en la pestaña Páginas de reserva para ver aquí la agenda del día." />
        : <>
          <div className="agenda-summary" aria-label="Resumen del día">
            <div className="agenda-summary-badge"><strong>{fetchingReservations ? '—' : summary.total}</strong><span>Reservas hoy</span></div>
            <div className="agenda-summary-badge"><strong>{summary.occupancyPct === null ? '—' : `${summary.occupancyPct}%`}</strong><span>Ocupación</span></div>
            <div className="agenda-summary-badge is-warn"><strong>{fetchingReservations ? '—' : summary.noShows}</strong><span>No-shows</span></div>
          </div>
          <section className="reservation-readiness solicitudes-del-dia"><div><span className="page-eyebrow">SOLICITUDES DE GRUPO</span><h2>Grupos y eventos</h2><p className="page-subtitle">No ocupan agenda hasta que el equipo acuerde una fecha y cree la reserva definitiva.</p></div>{groupRequests.length === 0 ? <p className="page-subtitle">No hay solicitudes pendientes para este local.</p> : <div className="reservation-request-list">{groupRequests.map((request) => { const details = request.details || {}; return <article key={request.id} className="reservation-request-card"><div><strong>{request.guestName} · {request.partySize} personas</strong><span>{NOMBRE_DE_CATEGORIA[request.eventType] ?? request.eventType}{request.preferredDate ? ` · ${request.preferredDate}` : ''}{request.preferredTime ? ` · ${request.preferredTime}` : ''}</span><small>{request.guestPhone || 'Sin teléfono'}{request.guestEmail ? ` · ${request.guestEmail}` : ''}</small>{request.quoteAmount && <small className="solicitud-precio">Precio anotado: ${Number(request.quoteAmount).toLocaleString('es-CL')}{request.quoteExpiresAt ? ` · vence ${new Date(request.quoteExpiresAt).toLocaleDateString('es-CL')}` : ''}</small>}{request.notes && <p className="page-subtitle">{request.notes}</p>}<details><summary>Ver detalles ingresados</summary><dl className="success-summary"><dt>Fecha solicitada</dt><dd>{request.preferredDate || 'Por acordar'} {request.preferredTime || ''}</dd>{Boolean(details.serviceId) && <><dt>Servicio</dt><dd>{(activeForm?.servicesConfig || []).find((sv) => sv.id === details.serviceId)?.name || String(details.serviceId)}</dd></>}{Boolean(details.resourceId) && <><dt>Zona</dt><dd>{(activeForm?.resourcesConfig || []).find((zn) => zn.id === details.resourceId)?.name || String(details.resourceId)}</dd></>}{Boolean(details.childrenCount) && <><dt>Niños</dt><dd>{String(details.childrenCount)}</dd></>}{Boolean(details.accessibilityNeed) && <><dt>Accesibilidad</dt><dd>{String(details.accessibilityNeed)}</dd></>}{Boolean(details.dietaryNotes) && <><dt>Restricciones alimentarias</dt><dd>{String(details.dietaryNotes)}</dd></>}{respuestasLegibles(details.answers as Record<string, unknown> | undefined, activeForm?.fieldSchema).map((item) => <Fragment key={item.clave}><dt>{item.etiqueta}</dt><dd>{item.valor}</dd></Fragment>)}{origenDeSolicitud(request) && <><dt>Origen</dt><dd>{origenDeSolicitud(request)}</dd></>}</dl></details>{request.quoteAmount && <small>Cotización interna: ${Number(request.quoteAmount).toLocaleString('es-CL')} {request.quoteExpiresAt ? `· vence ${new Date(request.quoteExpiresAt).toLocaleDateString('es-CL')}` : ''}</small>}</div><div><span className={`solicitud-estado es-${request.status === 'pending' ? tonoDeEspera(request.createdAt) : 'resuelta'}`}>
                {({ pending: 'Sin responder', contacted: 'Contactada', quoted: 'Cotizada', converted: 'Convertida', closed: 'Cerrada' } as Record<string, string>)[request.status] ?? request.status}
                {request.status === 'pending' && esperandoDesde(request.createdAt) ? ` · ${esperandoDesde(request.createdAt)}` : ''}
              </span>{(() => { const wsp = whatsappDeSolicitud(request.guestPhone, request.guestName, request.partySize, { monto: request.quoteAmount, detalle: request.quoteMessage }); return wsp ? <a className="btn btn-primary btn-sm" href={wsp} target="_blank" rel="noopener noreferrer">Responder por WhatsApp</a> : null; })()}{request.status === 'pending' && <button className="btn btn-outline btn-sm" type="button" disabled={updateGroupRequest.isPending} onClick={() => updateGroupRequest.mutate({ id: request.id, body: { status: 'contacted' } })}>Marcar contactada</button>}{['pending', 'contacted'].includes(request.status) && <button className="btn btn-outline btn-sm" type="button" onClick={() => { setQuoteRequest(request); setQuote({ amount: '', message: '', expiresAt: '' }); }}>{request.quoteAmount ? 'Editar precio' : 'Anotar precio'}</button>}{!['converted', 'closed'].includes(request.status) && <><Link className="btn btn-outline btn-sm" to={`${clientMode ? '/portal/reservations' : '/reservations'}?tab=groups&convertir=${encodeURIComponent(request.id)}`}>Crear reserva</Link><Link className="btn btn-outline btn-sm" to={`${clientMode ? '/portal/reservations' : '/reservations'}?tab=groups&cerrar=${encodeURIComponent(request.id)}`}>Cerrar sin reserva</Link></>}</div></article>; })}</div>}</section>
          {closeDay.error && <p className="error-text">{closeDay.error instanceof Error && closeDay.error.message ? closeDay.error.message : 'No se pudo cerrar el turno.'}</p>}
          {totalDelDia > reservations.length && <p className="ajustes-alerta">El tablero muestra {reservations.length} de {totalDelDia} reservas del día; el resumen cuenta todas.</p>}

          {reservationsError
            ? (isForbiddenError(reservationsError) ? <ForbiddenState /> : <QueryErrorState title="No pudimos cargar las reservas del día" message={reservationsError.message} error={reservationsError} onRetry={() => void refetchReservations()} retrying={fetchingReservations} />)
            : loadingReservations
              ? <LoadingSpinner text="Cargando reservas del día..." />
              : <>
                {zones.length > 1 && <div className="agenda-zone-tabs" role="tablist" aria-label="Zonas">
                  {zones.map((zone) => <button
                    key={zone.id}
                    type="button"
                    role="tab"
                    aria-selected={mobileZone ? mobileZone === zone.id : zone === zones[0]}
                    className={(mobileZone ? mobileZone === zone.id : zone === zones[0]) ? 'active' : ''}
                    onClick={() => setMobileZone(zone.id)}
                  >{zone.name}<span>{reservationsByZone.get(zone.id)?.length ?? 0}</span></button>)}
                </div>}

                <div className="agenda-board">
                  {zones.map((zone) => {
                    const items = reservationsByZone.get(zone.id) ?? [];
                    const isHiddenOnMobile = zones.length > 1 && (mobileZone ? mobileZone !== zone.id : zone !== zones[0]);
                    return <section key={zone.id} className={`agenda-column ${isHiddenOnMobile ? 'is-hidden-mobile' : ''}`} aria-label={zone.name}>
                      <header className="agenda-column-head"><h2>{zone.name}</h2><span>{items.length}</span></header>
                      {items.length === 0
                        ? <p className="agenda-column-empty">Sin reservas</p>
                        : <div className="agenda-column-body">
                          {items.map((reservation) => {
                            const option = findStatusOption(RESERVATION_STATUS_OPTIONS, reservation.status);
                            const color = option?.color ?? CYCLE_COLORS.pending;
                            return <button
                              key={reservation.id}
                              type="button"
                              className="agenda-card"
                              style={{ '--card-color': color } as React.CSSProperties}
                              onClick={() => { setDetalle(reservation); setMotivoCancelacion(''); }}
                            >
                              <div className="agenda-card-time">{new Date(reservation.startsAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })}</div>
                              <div className="agenda-card-body">
                                <strong>{reservation.guestName}</strong>
                                <span>{reservation.partySize} persona{reservation.partySize === 1 ? '' : 's'}{contactoDe(reservation) === TEXTO_PROTEGIDO ? ` · ${TEXTO_PROTEGIDO}` : telefonoDe(reservation) ? ` · ${telefonoDe(reservation)}` : ''}</span>
                                {(() => {
                                  // Alergias, niños y accesibilidad se deciden al sentar a la mesa, no al
                                  // revisar el listado despues del turno.
                                  const destacadas = respuestasDestacadas(reservation.answers, activeForm?.fieldSchema);
                                  return destacadas.length > 0 && <span className="agenda-card-flags">{destacadas.map((item) => <em key={item.clave} title={`${item.etiqueta}: ${item.valor}`}>{item.etiqueta}: {item.valor}</em>)}</span>;
                                })()}
                              </div>
                              <span className="agenda-card-status" title={option?.label ?? reservation.status}>{option?.icon ?? '●'}</span>
                            </button>;
                          })}
                        </div>}
                    </section>;
                  })}
                </div>

                <ul className="agenda-legend" aria-label="Referencia de colores de estado">
                  {RESERVATION_STATUS_OPTIONS.map((option) => <li key={option.value}><span className="agenda-legend-dot" style={{ background: option.color }} />{option.label}</li>)}
                </ul>
              </>}
        </>}
    <Modal open={Boolean(detalle)} onClose={() => { setDetalle(null); setMotivoCancelacion(''); }} title={detalle ? `${detalle.guestName} · ${new Date(detalle.startsAt).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', timeZone: activeForm?.timezone })}` : 'Reserva'}>
      {detalle && <div className="modal-form">
        {/* La misma ficha que en la lista: quien recibe necesita la mesa, el cupón y si ya vino antes. */}
        <FichaDeReserva reserva={detalle} local={activeForm} onGuardada={() => { void refetchReservations(); }} />
        {actualizarReserva.error && <p className="error-text">{actualizarReserva.error instanceof Error && actualizarReserva.error.message ? actualizarReserva.error.message : 'No se pudo actualizar la reserva. Revisa el estado e inténtalo otra vez.'}</p>}
        {['pending', 'confirmed', 'rescheduled'].includes(detalle.status) ? <>
          <div className="modal-actions">
            <button type="button" className="btn btn-primary" disabled={actualizarReserva.isPending} onClick={() => actualizarReserva.mutate({ id: detalle.id, body: { status: 'attended' } })}>Asistió</button>
            <button type="button" className="btn btn-outline" disabled={actualizarReserva.isPending} onClick={() => actualizarReserva.mutate({ id: detalle.id, body: { status: 'no_show' } })}>No asistió</button>
          </div>
          <label>Cancelar desde el local — motivo<input className="input" value={motivoCancelacion} onChange={(event) => setMotivoCancelacion(event.target.value)} placeholder="Ej. el local cerró por corte de agua" /></label>
          <div className="modal-actions"><button type="button" className="btn btn-outline" disabled={actualizarReserva.isPending || !motivoCancelacion.trim()} onClick={() => setConfirmaCancelar(true)}>Cancelar reserva</button></div>
        </> : <p className="page-subtitle">Esta reserva ya está cerrada, así que no admite cambios de asistencia.</p>}
      </div>}
    </Modal>
    {confirmaCancelar && detalle && <ConfirmarAccion
      titulo={`Cancelar la reserva de ${detalle.guestName}`}
      empresa={empresaParaConfirmar}
      consecuencia="La reserva queda cancelada por el local, el cupo se libera y se registra el motivo."
      confirmar="Cancelar la reserva"
      enCurso={actualizarReserva.isPending}
      onCancelar={() => setConfirmaCancelar(false)}
      onConfirmar={() => actualizarReserva.mutate({ id: detalle.id, body: { status: 'cancelled_business', cancellationReason: motivoCancelacion.trim() } }, { onSettled: () => setConfirmaCancelar(false) })}
    />}
    {confirmaCierre && <ConfirmarAccion
      titulo="Cerrar el turno"
      empresa={empresaParaConfirmar}
      consecuencia="Se marcarán como asistidas las reservas abiertas de este turno y quedará registrado."
      confirmar="Cerrar el turno"
      irreversible={false}
      enCurso={closeDay.isPending}
      onCancelar={() => setConfirmaCierre(false)}
      onConfirmar={() => closeDay.mutate(undefined, { onSettled: () => setConfirmaCierre(false) })}
    />}
    <Modal open={pausaOpen} onClose={() => setPausaOpen(false)} title="Pausar reservas">
      <div className="modal-form">
        <p className="page-subtitle">La página pública deja de ofrecer horarios hasta la fecha indicada. No cancela reservas ya tomadas ni despublica el local.</p>
        <label>Reanudar automáticamente el<input className="input" type="datetime-local" min={utcToLocalInput(new Date().toISOString(), activeForm?.timezone || 'America/Santiago')} value={pausaHasta} onChange={(event) => setPausaHasta(event.target.value)} /></label>
        {pausarReservas.error && <p className="error-text">{pausarReservas.error instanceof Error && pausarReservas.error.message ? pausarReservas.error.message : 'No se pudo cambiar la pausa. Revisa la fecha e inténtalo otra vez.'}</p>}
        <div className="modal-actions">
          <button type="button" className="btn btn-outline" onClick={() => setPausaOpen(false)}>Cancelar</button>
          {activeForm?.designConfig?.bookingPausedUntil && <button type="button" className="btn btn-outline" disabled={pausarReservas.isPending} onClick={() => pausarReservas.mutate('')}>Quitar pausa</button>}
          <button type="button" className="btn btn-primary" disabled={pausarReservas.isPending || !pausaHasta} onClick={() => pausarReservas.mutate(pausaHasta)}>{pausarReservas.isPending ? 'Guardando...' : 'Pausar'}</button>
        </div>
      </div>
    </Modal>
    <Modal open={blockOpen} onClose={() => setBlockOpen(false)} title="Bloquear por evento privado">
      <form className="modal-form" onSubmit={(event) => { event.preventDefault(); if (!blockStart || !blockEnd || new Date(blockEnd) <= new Date(blockStart)) return; createBlock.mutate(); }}>
        <p className="page-subtitle">El tramo dejará de estar disponible para nuevas reservas. Si existen reservas en ese horario, revisa la agenda y contáctalas antes de cerrar el evento.</p>
        <label>Motivo interno<input className="input" value={blockReason} onChange={(event) => setBlockReason(event.target.value)} required maxLength={180} /></label>
        <div className="form-row"><label>Desde<input className="input" type="datetime-local" min={ahoraEnInputLocal()} value={blockStart} onChange={(event) => setBlockStart(event.target.value)} required /></label><label>Hasta<input className="input" type="datetime-local" min={blockStart || ahoraEnInputLocal()} value={blockEnd} onChange={(event) => setBlockEnd(event.target.value)} required /></label></div>
        {createBlock.error && <p className="error-text">{createBlock.error instanceof Error ? createBlock.error.message : 'No se pudo crear el bloqueo. Verifica las fechas e inténtalo otra vez.'}</p>}
        <div className="modal-actions"><button type="button" className="btn btn-outline" onClick={() => setBlockOpen(false)}>Cancelar</button><button className="btn btn-primary" disabled={createBlock.isPending}>{createBlock.isPending ? 'Bloqueando...' : 'Confirmar bloqueo'}</button></div>
      </form>
    </Modal>
    <Modal open={Boolean(quoteRequest)} onClose={() => setQuoteRequest(null)} title="Anotar el precio que le pasaste">
      <form className="modal-form" onSubmit={(event) => { event.preventDefault(); if (quoteRequest) updateGroupRequest.mutate({ id: quoteRequest.id, body: { status: 'quoted', quoteAmount: Number(quote.amount), quoteMessage: quote.message, quoteExpiresAt: quote.expiresAt || undefined } }); }}><p className="page-subtitle">Se registra para el equipo; todavía no se envía al cliente ni confirma un cupo. Coordina con la persona y crea la reserva definitiva cuando acuerden fecha y condiciones.</p><label>Monto total<input className="input" type="number" min="0" required value={quote.amount} onChange={(event) => setQuote({ ...quote, amount: event.target.value })} /></label><label>Detalle interno<textarea className="input" required maxLength={5000} value={quote.message} onChange={(event) => setQuote({ ...quote, message: event.target.value })} placeholder="Incluye menú, extras, anticipo y condiciones." /></label><label>Vigencia <small>(opcional)</small><input className="input" type="datetime-local" value={quote.expiresAt} onChange={(event) => setQuote({ ...quote, expiresAt: event.target.value })} /></label>{updateGroupRequest.error && <p className="error-text">No se pudo guardar el precio.</p>}<div className="modal-actions"><button type="button" className="btn btn-outline" onClick={() => setQuoteRequest(null)}>Cancelar</button><button className="btn btn-primary" disabled={updateGroupRequest.isPending}>{updateGroupRequest.isPending ? 'Guardando...' : 'Guardar el precio'}</button></div></form>
    </Modal>
  </div>;
}
