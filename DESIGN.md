# Design System: PaySplit

**Figma source:** [PaySplit (Copy)](https://www.figma.com/design/KlJhBZvnaugNYpR9O85D1q/PaySplit--Copy-)
**Figma file key:** `KlJhBZvnaugNYpR9O85D1q`
**Reference pages:** `Web App design` (`1:8`), `Style Guide / Design system` (`1:5`), and `User Flow` (`6455:16468`)
**Implementation:** `app/globals.css` (tokens) and `app/layout.tsx` (fonts)
**Scope:** Customer web app. Desktop web frames are the visual target. Mobile frames are parity reference only.

## 1. Visual Theme & Atmosphere

PaySplit is an airy, precise personal-finance workspace for salaried workers who want their payday handled automatically. The visual language is calm and operational: a soft neutral canvas, flat white surfaces, thin warm-grey borders, deep navy text, and one clear blue action color. Dense financial data stays readable through generous spacing, a clear type hierarchy, and restrained use of color for meaning.

The interface uses asymmetric dashboard compositions rather than centered marketing layouts. Large numbers and balances carry the hierarchy. Cards are contained by structure, not heavy shadows. Decoration is low, and every mark on screen should explain a balance, a destination, a rule, a status, or an action.

## 2. Color Palette & Roles

### Surfaces and neutrals

| Token | Hex | Role |
|---|---|---|
| Canvas | `#F7F7F7` | App background and page canvas |
| Surface | `#FFFFFF` | Cards, header, dialogs, dropdowns, form fields |
| Ink | `#171918` | Primary text, headings, key values |
| Charcoal | `#323232` | Strong secondary text and high-emphasis labels |
| Gray 800 | `#414141` | Default navigation labels and dense body text |
| Gray 700 | `#5F5F5F` | Muted copy, helper text, metadata (also `--muted-foreground`) |
| Gray 600 | `#7C7C7C` | Disabled or tertiary labels where contrast permits |
| Gray 400 | `#AEAEAE` | Decorative icons, disabled outlines |
| Gray 200 | `#D7D7D7` | Progress tracks and subtle separators |
| Border | `#E4E4E4` | Structural card borders, header rule, dividers |
| Soft border | `#EBEBEB` | Inner row dividers and quiet table rules |
| Input border | `#D0D5DD` | Form field outline at rest |

### Primary blue scale

The primary color is the single action accent. Use Blue 500 for buttons, links, focus rings, active header underlines, and positive highlights. Use Blue 850 for the deep dashboard hero background and high-contrast headings on light surfaces.

| Token | Hex | Role |
|---|---|---|
| Blue 850 | `#0F324A` | Deep navy hero surface, display text on light brand panels |
| Blue 800 | `#144362` | Secondary deep-surface fill |
| Blue 700 | `#1F6493` | Dark blue hover/pressed accents |
| Blue 600 | `#2986C4` | Primary button hover |
| Blue 500 | `#33A7F5` | Primary action, active nav underline, links, focus ring |
| Blue 400 | `#5CB9F7` | Hover highlights, progress segments |
| Blue 300 | `#85CAF9` | Soft chart segments, secondary data marks |
| Blue 200 | `#ADDCFB` | Decorative fills on dark surfaces |
| Blue 150 | `#C2E5FC` | Light chart and progress fills |
| Blue 100 | `#D6EDFD` | Soft selected surfaces |
| Blue 50 | `#EBF6FE` | Selected nav/row background, active tab surface, info background |

### Accent and semantic colors

| Token | Hex | Role |
|---|---|---|
| Green accent | `#34C759` | Positive data marks, success chart segments |
| Success | `#1F8A43` | Success text and icons where AA contrast is required |
| Success surface | `#EEF5F0` | Success badge and banner backgrounds |
| Orange accent | `#FF9538` | Attention, warning chart segments, highlights |
| Warning | `#B25E09` | Warning text with AA contrast |
| Warning surface | `#FFF4E5` | Warning banner background |
| Red accent | `#FF383C` | Error icons and negative chart marks |
| Destructive | `#D92D20` | Error text, destructive actions, invalid fields |

### Color rules

- Use `#FFFFFF` cards on `#F7F7F7` canvas. Do not tint entire pages blue.
- Do not use pure black `#000000` in product UI.
- Do not introduce purple, neon gradients, glow shadows, or a second competing action color.
- Text must meet WCAG AA. Use Gray 700 or darker for body copy. Reserve Gray 500 and lighter for large decorative elements only.
- Color must never be the only signal for status. Pair it with text or an icon.

## 3. Typography Rules

- **Display and headings:** Poppins (`--font-display`), weights 500 and 600. Use for the wordmark, page titles, card titles, section headings, and large monetary values. Tighten tracking slightly (`-0.02em` to `-0.03em`) on large headings.
- **Body and interface:** Inter (`--font-sans`), weights 400 and 500, with 600 for active navigation and emphasis. Use for body copy, form labels, navigation, table cells, and metadata.
- **Numbers:** Use tabular numerals (`tabular-nums`) for balances, allocations, percentages, dates, and table amounts.
- **Scale:** Page title 28 to 36px on desktop and 24 to 30px on mobile. Section title 18 to 22px. Card value 24 to 32px. Body 14 to 16px. Metadata and labels 12 to 13px. Navigation 14px.
- **Email and auth headings:** Keep the existing larger editorial onboarding/auth display treatment consistent with the Poppins display stack.
- **Copy rules:** Sentence case for labels and actions. Use plain verbs in buttons ("Save changes", not "Submit"). No em dashes in interface copy. Avoid all-caps except in rare status tags already defined by the product.

## 4. Spacing, Shape, and Elevation

- **Base spacing unit:** 4px. Common steps: 4, 8, 12, 14, 16, 20, 24, 28, 32, 36, 40, 48, 56.
- **Page gutter:** 36px on desktop (`lg:px-9`), 24px on tablet (`sm:px-6`), 16px on mobile (`px-4`).
- **Header height:** 64px.
- **Content max width:** 1440px for the app frame. Focused forms and onboarding content use narrower max widths (32 to 40rem).
- **Radii:** Small controls and badges 8 to 10px. Navigation pills, inputs, and buttons 12px. Cards and panels 16 to 20px. Feature/account cards and dialogs 24 to 28px. Pills and avatars are fully round.
- **Elevation:** Default to flat surfaces with a 1px `#E4E4E4` border. Use a soft navy-tinted shadow only for floating layers such as menus and mobile drawers (`rgba(15,50,74,0.28)` at large blur and negative spread). No glowing shadows.
- **Borders:** Use borders for grouping and row separation. Avoid nesting a bordered card inside another bordered card unless the outer container is a true page section.

## 5. Component Stylings

- **App shell / top bar:** White 64px sticky header with a single bottom border. Brand mark sits 36px from the left edge on desktop. Primary navigation is centered with 14px labels. The active link has a 2px Blue 500 underline sitting on the header border and `aria-current="page"`. The right side holds the account pill. On screens below 1024px the primary nav becomes a right-side navigation drawer with a backdrop, close button, user summary, and vertical links.
- **Brand mark:** Blue circular mark with a white diagonal slash and thin blue tips, paired with the "Paysplit" wordmark. Links to `/dashboard` inside the app shell and `/` in public auth surfaces.
- **Account menu:** 44px tall outlined pill with circular initial avatar, first name, and chevron. Opens a right-aligned menu containing Settings and Sign out. Supports Escape, outside click, and visible sign-out failure feedback.
- **Buttons:** Primary is Blue 500 fill, white text, 12px radius, 44 to 48px height, with Blue 600 hover. Secondary is white or transparent with a 1px border. Destructive actions use red text on a soft red surface, not a bright red slab unless irreversible. Every interactive target is at least 44px on mobile.
- **Cards:** White surface, 16 to 20px radius, 1px `#E4E4E4` border, 20 to 24px padding. Dashboard summary cards may use a Blue 50 tint for a single highlighted context. Large hero/account areas may use the deep Blue 850 surface with white text.
- **Inputs and forms:** Label above the field, helper text below when needed, inline error below in Destructive. Fields are 48px tall, 12px radius, white fill, 1px `#D0D5DD` border, and a 3px Blue 500 focus ring at low opacity. Invalid fields use a destructive border and ring.
- **Tabs and filters:** Pill or underline treatments with an active Blue 50/Blue 850 or Blue 500 underline treatment. Inactive states use Gray 800 text. Touch targets remain 44px minimum.
- **Tables and activity lists:** White surface with a softly rounded outer border. Header labels are 13px muted text. Rows are separated by 1px `#EBEBEB` rules, not individual cards. Amounts are right-aligned and tabular. Status appears as a small tinted text badge (for example green Success or amber Pending).
- **Badges and status:** Rounded pills with a low-saturation tinted background and readable text color. Never rely on the tint alone; include the status word.
- **Loading states:** Skeleton blocks that mirror the final layout dimensions. No generic spinner as the primary loading experience. Loading containers set `aria-busy="true"` and provide a textual status for assistive technology.
- **Empty states:** A composed explanation of what is missing and one clear action to populate it. Do not show fake sample balances or placeholder transactions as if they were real.
- **Error states:** Plain explanation of what failed, reassurance about account safety when appropriate, and a retry action. Validation errors sit with the field and use an alert where the whole form fails.
- **Icons:** Use Lucide line icons at 16 to 20px, 1.75 to 2px stroke. Icons are supporting signals, not the only label for a control.

## 6. Layout Principles

- Use a desktop-first content rhythm that collapses cleanly to one column below 768px.
- The shell is a 3-zone header (brand, centered primary nav, account actions) and a single main landmark with a skip link.
- Dashboard and data pages use CSS Grid with explicit minmax tracks and asymmetric splits where it improves hierarchy. Do not use percentage math hacks.
- All full-height screens use `min-h-svh`. Do not use `h-screen`.
- Keep body line lengths below roughly 65 to 75 characters.
- Keep every navigation destination real. Until a page is built, the shell links to a protected placeholder screen with a clear "Coming soon" label rather than dead links.
- No horizontal overflow at 320px. Tables and activity rows collapse to stacked metadata or horizontal scrolling inside the table region, never the page.
- Preserve focus visibility on every interactive element. Respect `prefers-reduced-motion`.

## 7. Motion and Interaction

- Default transitions are 150 to 200ms, ease-out, limited to color, border, opacity, and transform.
- Use motion to confirm interaction: active underline, menu open/close, drawer slide, button press, skeleton pulse.
- Do not add decorative perpetual motion to financial data. Loading shimmer and reduced-motion alternatives are enough.
- Menus and drawers close on Escape and return focus to their trigger where possible.

## 8. Anti-Patterns (Banned)

- No pure black `#000000` text or surfaces.
- No purple, neon, rainbow, or multi-color gradient washes.
- No heavy drop shadows, outer glows, or glassmorphism on every surface.
- No pill-shaped treatment for every control; reserve full-round shapes for avatars, status tags, and progress bars.
- No nested bordered cards or repeated identical feature-card grids without a data reason.
- No nav links to missing pages and no dead buttons or placebo controls.
- No fake balances, fake statistics, fake testimonials, or invented activity rows.
- No generic placeholder names, stock profile photos, or emoji icons.
- No em dashes in interface copy.
- No centered hero marketing sections inside the customer app.
- No low-contrast grey text on grey surfaces.
