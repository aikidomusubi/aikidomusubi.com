// The invented register scripts/panel-serve.ts loads through /registro/sync.
// An invented register, as its script sends it, so that Transición and
// Registro have households to show: a family of three, a debt, no email,
// somebody not continuing, a long note, and two who already moved over.
export const HEADER = ['id', 'estado', 'nombre', 'apellidos', 'nacimiento', 'menor', 'centro', 'alta_dojo', 'alumno_de', 'exento', 'familia', 'email_de_quien_paga', 'idioma',
  'cuota_actual', 'categoria_actual', 'importe', 'forma_pago', 'pagado_desde', 'pagado_hasta', 'debe', 'abono_polideportivo', 'sigue', 'cuota_2027', 'estado_2027', 'notas'];
const R = (id: string, nombre: string, apellidos: string, fam: string, email: string, o: Partial<Record<string, string>> = {}) =>
  HEADER.map((h) => ({ id, estado: 'activo', nombre, apellidos, centro: 'BDN-MUS', alta_dojo: '2021-09-01', exento: 'no', familia: fam,
    email_de_quien_paga: email, cuota_actual: 'mensual', categoria_actual: 'adulto', importe: '35', forma_pago: 'remesa',
    pagado_desde: '2026-12-01', pagado_hasta: '2026-12-31', menor: 'no', ...o } as Record<string, string>)[h] ?? '');
export const ROWS = [
  R('A-0001', 'Montserrat Eulàlia', 'Fernández de la Peña Bartolomé', 'F01', 'montserrat.fernandez.delapena@example.com',
    { cuota_actual: 'anual', categoria_actual: 'familiar', importe: '500', pagado_desde: '2026-06-01', pagado_hasta: '2027-05-31', notas: 'Pagó el año en junio en efectivo; prefiere que le escribamos en catalán y por la tarde' }),
  R('A-0002', 'Arnau', 'Fernández de la Peña', 'F01', '', { nacimiento: '2014-03-12', menor: 'sí', categoria_actual: 'familiar', pagado_hasta: '2027-05-31' }),
  R('A-0003', 'Bruna', 'Fernández de la Peña', 'F01', '', { nacimiento: '2016-11-02', menor: 'sí', categoria_actual: 'familiar', pagado_hasta: '2027-05-31' }),
  R('A-0004', 'Xavier', 'Roca Pons', 'F02', 'xavier.roca@example.com', { debe: '70', alumno_de: 'Rosa Duran' }),
  R('A-0005', 'Teresa', 'Gil Sala', 'F03', ''),
  R('A-0006', 'Oriol', 'Pons Bosch', 'F04', 'oriol.pons@example.com', { sigue: 'no' }),
  R('A-0007', 'Elena', 'Martí Rius', 'F05', 'elena.marti@example.com', { cuota_actual: 'trimestral', importe: '99', pagado_desde: '2026-11-01', pagado_hasta: '2027-01-31' }),
  R('A-0008', 'Sergi', 'Camps Roig', 'F06', 'sergi.camps@example.com', { pagado_hasta: '' }),
  R('A-0009', 'Jordi', 'Mas Puig', 'F07', 'jordi.mas@example.com', { alumno_de: 'Rosa Duran' }),
  R('A-0010', 'Laia', 'Puig Soler', 'F08', 'laia@example.com', { alumno_de: 'Miquel Sans' }),
  R('A-0011', 'Andreu', 'Vidal', 'F09', 'andreu.vidal@example.com', { exento: 'sí' }),
  // Signed up online: no old fee, so no pagado_hasta, and no warning about it.
  R('A-0012', 'Marta', 'Serra Mas', 'F10', 'marta.serra@example.com', { pagado_desde: '', pagado_hasta: '', cuota_2027: 'efectivo mes', estado_2027: 'inscrito' }),
  R('A-0013', 'Pol', 'Serra Mas', 'F10', '', { menor: 'sí', pagado_desde: '', pagado_hasta: '', cuota_2027: 'efectivo mes', estado_2027: 'inscrito', alumno_de: 'Rosa Duran' }),
  R('A-0014', 'Carla', 'Vidal Puig', 'F11', 'carla.vidal@example.com', { pagado_desde: '', pagado_hasta: '', cuota_2027: 'mes', estado_2027: 'inscrito', alumno_de: 'Rosa Duran' })
];
