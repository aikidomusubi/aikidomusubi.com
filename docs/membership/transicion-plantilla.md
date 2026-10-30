# Lista de socios para el periodo de transición

Una fila **por persona**, no por familia. Se abre con Excel, Numbers o Google Sheets.
Las filas EJEMPLO son inventadas: bórralas al rellenar.

**La lista rellenada nunca va al repositorio** (es público). Se deja en `Temp/documents/`,
que git ignora, y de ahí se carga en el sistema de cuotas.

| Columna | Qué poner |
|---|---|
| `familia` | El mismo número o nombre para todas las personas que pagan juntas. Una persona sola también lleva el suyo. |
| `nombre`, `apellidos` | Como en la hoja de inscripción. |
| `email_de_quien_paga` | Solo en la fila de quien paga; a ese correo llegan los avisos y el enlace de toda la familia. |
| `nacimiento_menores` | Solo menores de 17: año y mes, `2015-04`. Decide la cuota hasta 16 años. |
| `espacio` | `badalona`, `espronceda`, `sant-adria` o `ub`. |
| `fecha_alta` | Cuándo empezó en el dojo. Quien empezó desde el 1 de octubre de 2026 recibe el keikogi si elige trimestre o año. Si no se sabe, el año basta. |
| `cuota_actual` | `mensual`, `trimestral`, `semestral` o `anual`. |
| `categoria_actual` | Como en la tabla 2024-25: `adulto`, `infantil`, `familiar`, `familia adultos`, `familia infantil`, o lo que se aplique de verdad. |
| `importe` | Lo que paga la familia por ese periodo, en euros, en la fila de quien paga. |
| `forma_pago` | `remesa`, `efectivo` o `transferencia`. |
| `pagado_desde`, `pagado_hasta` | El periodo que tiene pagado ahora, `2026-11-01` y `2027-10-31`. **`pagado_hasta` es la columna de la que depende todo**: decide cuándo se pasa cada persona. |
| `debe` | Euros pendientes del sistema antiguo, o `0`. |
| `abono_polideportivo` | `sí` si tiene abono del CxEM Espronceda o de Marina-Besòs. |
| `sigue` | `sí`, `no` o `no sé`. |
| `notas` | Cualquier acuerdo especial (descuentos, pausas por lesión, becas…). Cada uno se trata aparte. |

Si un dato no se sabe, se deja en blanco: el correo de diciembre pide a cada socio que
confirme su fecha, y así se completa.
