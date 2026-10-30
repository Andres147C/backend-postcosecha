import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Valores NUMERIC de PostgreSQL llegan como texto: se leen como número. */
const decimal = { to: (v: number) => v, from: (v: string | null) => (v === null ? null : Number(v)) };

/** Tabla `recepciones` (la crea sql/postcosecha.sql; no se sincroniza). */
@Entity('recepciones')
export class Recepcion {
  @PrimaryGeneratedColumn()
  id: number;

  @Column({ name: 'registro_id' })
  registroId: number;

  @Column({ name: 'tarea_id' })
  tareaId: number;

  @Column({ name: 'lote_id' })
  loteId: number;

  @Column({ name: 'planta_id', type: 'integer', nullable: true })
  plantaId: number | null;

  @Column({ name: 'fecha_recepcion', type: 'date' })
  fechaRecepcion: string;

  @Column({ name: 'peso_recibido', type: 'numeric', transformer: decimal })
  pesoRecibido: number;

  @Column({ type: 'varchar' })
  tamano: string;

  @Column({ type: 'varchar' })
  calidad: string;

  @Column({ type: 'numeric', transformer: decimal })
  perdidas: number;

  @Column({ type: 'text', nullable: true })
  observacion: string | null;

  @Column({ name: 'registrado_por' })
  registradoPor: number;

  @CreateDateColumn({ name: 'creado_at', type: 'timestamptz' })
  creadoAt: Date;
}
