# Finanzas Móvil — Design System

> Sincronizado desde fuentes del proyecto. Todos los valores provienen de archivos existentes.

## Fuentes consultadas

| Fuente | Ruta |
|--------|------|
| Tailwind config | `tailwind.config.js` |
| Global CSS | `global.css` |
| Root layout | `app/_layout.tsx` |
| Theme constants | `constants/theme.ts` |
| UI library | `components/ui/*.tsx` |

---

## Colors

### Brand

| Token | Valor | Uso | Fuente |
|-------|-------|-----|--------|
| `brand-50` | `#eef2ff` | Fondos sutiles de marca | `tailwind.config.js` |
| `brand-100` | `#e0e7ff` | Hover/focus tenue de marca | `tailwind.config.js` |
| `brand-500` | `#465fff` | Color primario: botones, FAB, selección, acentos | `tailwind.config.js` |
| `brand-600` | `#3641f5` | Hover activo de elementos primarios | `tailwind.config.js` |

### Semánticos

| Token | Valor | Uso | Fuente |
|-------|-------|-----|--------|
| `success-500` | `#12b76a` | Confirmaciones, estados positivos, toast success | `tailwind.config.js` |
| `success-50` | `#ecfdf3` | Fondo success tenue | `tailwind.config.js` |
| `error-500` | `#f04438` | Errores, validaciones, toast error, borrar | `tailwind.config.js` |
| `error-50` | `#fef3f2` | Fondo error tenue | `tailwind.config.js` |
| `warning-500` | `#f79009` | Advertencias | `tailwind.config.js` |

### Escala de grises

| Token | Valor | Uso | Fuente |
|-------|-------|-----|--------|
| `gray-50` | `#f9fafb` | Fondos claros mínimos | `tailwind.config.js` |
| `gray-100` | `#f2f4f7` | Fondos claros | `tailwind.config.js` |
| `gray-200` | `#e4e7ec` | Bordes claros | `tailwind.config.js` |
| `gray-300` | `#d0d5dd` | Bordes intermedios | `tailwind.config.js` |
| `gray-400` | `#98a2b3` | Texto secundario claro | `tailwind.config.js` |
| `gray-500` | `#667085` | Texto terciario | `tailwind.config.js` |
| `gray-800` | `#1d2939` | Bordes oscuros, fondos de numpad | `tailwind.config.js` |
| `gray-900` | `#101828` | Fondo principal oscuro, surface base | `tailwind.config.js` |
| `gray-950` | `#07090e` | Fondo raíz de la app, bottom sheets | `tailwind.config.js` |
| `gray-dark` | `#0a0d14` | Fondo ultra oscuro | `tailwind.config.js` |

### Texto (ink)

| Token | Valor | Uso | Fuente |
|-------|-------|-----|--------|
| `ink-primary` | `#ffffff` | Texto principal sobre fondos oscuros | `tailwind.config.js` |
| `ink-secondary` | `#94a3b8` | Texto secundario, subtítulos | `tailwind.config.js` |
| `ink-tertiary` | `#64748b` | Texto descriptivo, captions | `tailwind.config.js` |
| `ink-muted` | `#475569` | Texto desactivado, placeholders | `tailwind.config.js` |

### Superficies

| Token | Valor | Uso | Fuente |
|-------|-------|-----|--------|
| `surface-base` | `#101828` | Superficie base (equivale a gray-900) | `tailwind.config.js` |
| `surface-elevated` | `#1a2231` | Tarjetas elevadas | `tailwind.config.js` |
| `surface-overlay` | `#262f41` | Overlays y elementos flotantes | `tailwind.config.js` |

### Vault (monedas)

| Token | Valor | Uso | Fuente |
|-------|-------|-----|--------|
| `vault-usd` | `#465fff` | Dólares estadounidenses | `tailwind.config.js` |
| `vault-eur` | `#3b82f6` | Euros | `tailwind.config.js` |
| `vault-usdt` | `#14b8a6` | Tether / USDT | `tailwind.config.js` |
| `vault-ves` | `#f43f5e` | Bolívares | `tailwind.config.js` |

### Valores locales de componentes

Estos colores se usan como literales en componentes pero no están declarados como tokens en `tailwind.config.js`:

| Valor | Uso | Fuente |
|-------|-----|--------|
| `#10b981` | Icono wallet, estado "procesado" | `components/ui/TemplateModal.tsx`, `components/ui/FixedExpenseWidget.tsx` |
| `#a78bfa` | Estado "no procesado" | `components/ui/FixedExpenseWidget.tsx` |
| `#8b5cf6` | Acento WeeklyScheduleSelector | `components/ui/WeeklyScheduleSelector.tsx` |
| `#f59e0b` | ConfirmModal tipo warning (nota: difiere de `warning-500` `#f79009`) | `components/ui/ConfirmModal.tsx` |
| `#4b5563` | Iconos secundarios en ConfirmModal y ActionBottomSheet (nota: cercano a `ink-muted` `#475569`) | `components/ui/ConfirmModal.tsx`, `components/ui/ActionBottomSheet.tsx` |

---

## Typography

### Familias tipográficas

| Familia | Archivo de fuente | Peso | Fuente |
|---------|-------------------|------|--------|
| `Outfit_400Regular` | `@expo-google-fonts/outfit` | 400 (Regular) | `app/_layout.tsx`, `tailwind.config.js` |
| `Outfit_600SemiBold` | `@expo-google-fonts/outfit` | 600 (SemiBold) | `app/_layout.tsx`, `tailwind.config.js` |
| `Outfit_700Bold` | `@expo-google-fonts/outfit` | 700 (Bold) | `app/_layout.tsx`, `tailwind.config.js` |

Alias Tailwind: `font-outfit` (400), `font-outfitSemiBold` (600), `font-outfitBold` (700).

### Letter-spacing

| Token | Valor | Fuente |
|-------|-------|--------|
| `tracking-tightest` | `-0.05em` | `tailwind.config.js` |
| `tracking-tighter` | `-0.03em` | `tailwind.config.js` |
| `tracking-tight` | `-0.025em` | Tailwind por defecto |
| `tracking-widest` | `0.1em` | Tailwind por defecto |

### Variantes (Typography.tsx)

| Variante | Tamaño | Tracking | Color por defecto | Peso por defecto | Fuente |
|----------|--------|----------|-------------------|------------------|--------|
| `balance` | `text-4xl` (36px) | `tracking-tightest` | `ink-primary` | regular | `components/ui/Typography.tsx` |
| `h1` | `text-3xl` (30px) | `tracking-tightest` | `ink-primary` | regular | `components/ui/Typography.tsx` |
| `h2` | `text-2xl` (24px) | `tracking-tighter` | `ink-primary` | regular | `components/ui/Typography.tsx` |
| `h3` | `text-xl` (20px) | `tracking-tight` | `ink-primary` | regular | `components/ui/Typography.tsx` |
| `body` | `text-base` (16px) | normal | `ink-primary` | regular | `components/ui/Typography.tsx` |
| `caption` | `text-sm` (14px) | normal | `ink-secondary` | regular | `components/ui/Typography.tsx` |
| `label` | `text-[10px]` | `tracking-widest` + `uppercase` | `ink-tertiary` | regular | `components/ui/Typography.tsx` |

---

## Radius

| Valor Tailwind | Píxeles | Uso | Fuente |
|----------------|---------|-----|--------|
| `rounded-xl` | 12px | Celdas activas de DatePicker | `components/ui/DatePickerBottomSheet.tsx` |
| `rounded-2xl` | 16px | Botones, inputs, celdas de numpad, toast | `components/ui/Button.tsx`, `Input.tsx`, `CustomNumpad.tsx`, `ToastBox.tsx` |
| `rounded-3xl` | 24px | GlassCard, opciones de SelectModal, acciones | `components/ui/GlassCard.tsx`, `SelectModal.tsx`, `ActionBottomSheet.tsx` |
| `rounded-[32px]` | 32px | Card de ConfirmModal | `components/ui/ConfirmModal.tsx` |
| `rounded-[40px]` | 40px | Esquina superior de BottomSheet | `components/ui/BaseBottomSheet.tsx` |
| `rounded-full` | 9999px | FAB, indicadores de selección | `components/ui/FAB.tsx`, `SelectModal.tsx` |

---

## Glassmorphism

Capas de transparencia para GlassCard. Fuente: `components/ui/GlassCard.tsx`.

| Intensidad | Fondo | Borde |
|------------|-------|-------|
| `low` | `rgba(255,255,255,0.03)` | `rgba(255,255,255,0.05)` |
| `medium` | `rgba(255,255,255,0.06)` | `rgba(255,255,255,0.1)` |
| `high` | `rgba(255,255,255,0.12)` | `rgba(255,255,255,0.2)` |

---

## Shadows

| Contexto | Valores | Fuente |
|----------|---------|--------|
| FAB | `shadowColor: #000`, `shadowOffset: {0, 12}`, `shadowOpacity: 0.4`, `shadowRadius: 16`, `elevation: 15` | `components/ui/FAB.tsx` |
| Toast | `shadowOffset: {0, 10}`, `shadowOpacity: 0.25`, `shadowRadius: 15` | `components/ui/ToastBox.tsx` |
| ConfirmModal | `shadow-2xl` (Tailwind) | `components/ui/ConfirmModal.tsx` |

---

## Motion

### BottomSheet (BaseBottomSheet)

Fuente: `components/ui/BaseBottomSheet.tsx`

| Fase | Propiedad | Duración | Easing |
|------|-----------|----------|--------|
| Entrada | translateY (600 → 0) | 250ms | `withTiming` |
| Entrada | backdrop opacity (0 → 1) | 250ms | `withTiming` |
| Salida | backdrop opacity (1 → 0) | 200ms | `withTiming` |
| Salida | translateY (0 → 600) | 250ms | `withTiming` + callback |

### Toast (ToastBox)

Fuente: `components/ui/ToastBox.tsx`

| Fase | Propiedad | Duración | Easing |
|------|-----------|----------|--------|
| Entrada | translateY (spring) | dinámico | tension: 60, friction: 8 |
| Entrada | opacity (0 → 1) | 200ms | timing |
| Salida | translateY (-150) | 300ms | timing |
| Salida | opacity (1 → 0) | 200ms | timing |

### Blur backdrop

Intensidad `20`, tint `dark`. Fuente: `BaseBottomSheet.tsx`, `ConfirmModal.tsx`, `ToastBox.tsx` (intensidad 80).

---

## Espaciado de referencia

Patrones de padding/margin observados en componentes:

| Contexto | Valor | Fuente |
|----------|-------|--------|
| Contenido de bottom sheets | `px-8` (32px) | `BaseBottomSheet.tsx`, `SelectModal.tsx` |
| Botones (horizontal) | `px-6` (24px) | `Button.tsx` |
| Inputs vertical entre campos | `mb-6` (24px) | `Input.tsx` |
| Padding interno de tarjetas | `p-8` (32px) | `ConfirmModal.tsx` |
| Altura de botones | 56px | `Button.tsx` (style) |
| Altura de inputs | 56px (`h-14`) | `Input.tsx` |
| FAB | `w-16 h-16` (64px) | `FAB.tsx` |

---

## Componentes UI

Librería en `components/ui/`. Reglas de uso del skill `finanzas-mobile-ui`.

### GlassCard

Contenedor con efecto glassmorphism. Props: `intensity` (`low` | `medium` | `high`), `className`. Siempre `rounded-3xl overflow-hidden`.

### Typography

Texto semántico. Props: `variant` (balance, h1-h3, body, caption, label), `weight` (regular, semibold, bold). Respeta overrides de color por `className`.

### Button

Wrapper de layout. Props: `label`/`title`, `variant` (`primary` | `outline`), `loading`. **Caveat:** no sobreescribir estilos compartidos via className. Altura 56px, `rounded-2xl`. Primario: `bg-brand-500`. Outline: `border border-gray-800`.

### Input

Campo de texto. Props: `label`, `error`, `showPasswordToggle`, `trailingAccessory`. Focus: `border-brand-500 bg-brand-500/5`. Error: `border-error-500/50`. Altura 56px, `rounded-2xl`.

### ConfirmModal

Modal de confirmación. Props: `title`, `description`, `type` (`danger` | `warning` | `info`), `confirmText`, `cancelText`, `loading`. Backdrop blur + overlay negro 60%. Card `rounded-[32px]`.

### BaseBottomSheet

Base para todos los bottom sheets. Props: `title`, `backgroundColor`, `maxHeight`, `showBlur`. Esquina superior `rounded-[40px]`. Indicador de arrastre: 48×6px `bg-white/10 rounded-full`.

### SelectModal

Selección de opciones con soporte de paginación. Opciones: `rounded-3xl`, seleccionada con `bg-brand-500/10 border-brand-500`.

### DatePickerBottomSheet

Calendario. Celdas de día: `w-[14.28%] h-12`. Día activo: `rounded-xl bg-brand-500`.

### BackgroundAura

Gradiente radial decorativo. Props: `color` (default `#465fff`), `size` (default 300), `opacity` (default 0.15). Posicionamiento absoluto.

### FAB

Botón flotante de acción. Props: `iconName`, `backgroundColor` (default `#465fff`), `iconColor`. 64px, `rounded-full`, sombra elevada. Haptic feedback al presionar.

### ToastBox

Notificación toast. Tipos: `success`, `error`, `info`. Fondo blur + color semántico 15% opacidad. Borde con 40% opacidad del color. Ancho 90% (máx 400px).

### ActionBottomSheet

Acciones rápidas: "Nuevo movimiento" y "Nueva transferencia". Usa `BaseBottomSheet` con `bg-gray-900`. Items con `bg-gray-800 rounded-3xl border-gray-700`.

### CustomNumpad

Teclado numérico. Teclas: `bg-gray-900 rounded-2xl border-gray-800`. Botón confirmar con color dinámico (default `#12b76a`). Botón borrar con `bg-error-500/10`.

---

## Fondo de la app

- Raíz: `#07090e` (`gray-950`) — configurado en `app/_layout.tsx` via `SystemUI.setBackgroundColorAsync` y `CustomDarkTheme.colors.background`
- Stack content: `#07090e` — `contentStyle.backgroundColor` en `Stack`
- Bottom sheets: `bg-gray-950` por defecto

---

## Iconografía

Librería: `@expo/vector-icons` (Ionicons). No es un token declarativo; se usa como dependencia directa en componentes.
