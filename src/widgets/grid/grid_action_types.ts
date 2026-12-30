import type { IconName } from '../icon'

export type GridActionValue<T, V> = V | ((row: T) => V)

interface GridCommand<T> {
  /** Unique among siblings, stable across row updates. */
  key: string
  label: GridActionValue<T, string>
  icon?: IconName
  danger?: boolean
  visible?: GridActionValue<T, boolean>
  disabled?: GridActionValue<T, boolean>
}

export type GridActionMenuEntry<T> =
  | { separator: true }
  | (GridCommand<T> & { invoke(row: T): void })
  | (GridCommand<T> & { items: readonly GridActionMenuEntry<T>[] })

export interface GridActionBase<T> extends GridCommand<T> {
  /** Foreground for an enabled inline button. Disabled and menu states use theme tokens. */
  color?: GridActionValue<T, import('../../theme/theme').Color>
  iconOnly?: boolean
  appearance?: 'button' | 'quiet'
  tooltip?: GridActionValue<T, string>
}

export interface GridButtonAction<T> extends GridActionBase<T> {
  kind?: 'button'
  invoke(row: T): void
}

export interface GridDropdownAction<T> extends GridActionBase<T> {
  kind: 'dropdown'
  items: readonly GridActionMenuEntry<T>[]
}

export interface GridSplitAction<T> extends GridActionBase<T> {
  kind: 'split'
  invoke(row: T): void
  items: readonly GridActionMenuEntry<T>[]
  primaryDisabled?: GridActionValue<T, boolean>
  menuDisabled?: GridActionValue<T, boolean>
}

export type GridAction<T> = GridButtonAction<T> | GridDropdownAction<T> | GridSplitAction<T>
