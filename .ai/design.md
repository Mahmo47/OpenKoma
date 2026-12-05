Below is a complete **product and technical design Markdown document for Codex**. It is written as an implementation-ready specification (engineering-oriented rather than conceptual).

---

# 📘 AI Manga Editor (Local) Design Document

## 1. Project Goals

Build a locally running AI manga editor that supports:

* Custom page sizes (for example, A4)
* Splitting the canvas into multiple manga panels
* Selecting and editing panels by clicking
* Generating images through an AI text-to-image API
* Non-destructive secondary cropping of panels
* Manga speech bubbles and text layout
* Highly flexible layouts (margins, spacing, and borders)

---

## 2. Technical Architecture

### 2.1 Technology Stack

```text
Frontend:
- React + TypeScript
- Zustand (state management)
- Konva.js (canvas operations)
- TailwindCSS (UI)

Backend (local):
- Node.js / Python (choose one)
- Provide a proxy for the AI text-to-image API

Data storage:
- Local JSON (project file)
- Images stored in a local directory
```

---

## 3. Core Data Structures

### 3.1 Project

```ts
type Project = {
  id: string
  name: string
  canvas: CanvasConfig
  panels: Panel[]
  bubbles: Bubble[]
}
```

---

### 3.2 Canvas

```ts
type CanvasConfig = {
  width: number      // pixels
  height: number
  preset?: "A4" | "A3" | "custom"
  dpi?: number
}
```

> Recommended A4 size:

```ts
A4: 2480 x 3508 (300dpi)
```

---

### 3.3 Panel

```ts
type Panel = {
  id: string

  // Position and size (relative to the canvas)
  x: number
  y: number
  width: number
  height: number

  // Style
  borderWidth: number
  borderColor: string
  borderRadius: number
  gap: number

  // Image
  image?: {
    original: string   // Original image path
    crop?: CropConfig  // Crop parameters
  }

  // AI generation parameters
  prompt?: string
  negativePrompt?: string
}
```

---

### 3.4 Crop (Non-destructive)

```ts
type CropConfig = {
  x: number
  y: number
  width: number
  height: number
  scale: number
}
```

> ⚠️ The original image must be preserved; only the visible area changes.

---

### 3.5 Bubble

```ts
type Bubble = {
  id: string

  type: "rect" | "rounded" | "circle"

  x: number
  y: number
  width: number
  height: number

  text: string

  // Layout
  direction: "horizontal" | "vertical"

  fontSize: number
  fontFamily: string

  // Style
  background: string
  borderColor: string
}
```

---

## 4. UI Design

### 4.1 Main Layout

```text
+--------------------------------------------------+
| Toolbar                                          |
+-------------------+------------------------------+
| Canvas            | Inspector Panel              |
|                   |                              |
| (Konva Stage)     | Properties                   |
|                   | - Panel information          |
|                   | - Prompt                     |
|                   | - Generate button            |
|                   |                              |
+-------------------+------------------------------+
```

---

### 4.2 Canvas Interactions

#### Basic Capabilities

* Click a panel → highlight it (outline)
* Drag a panel → move it
* Drag an edge → resize
* Multi-selection (optional)

---

### 4.3 Panel Splitting

Supports three methods:

#### 1️⃣ Automatic Grid

```ts
splitGrid(rows: number, cols: number)
```

#### 2️⃣ Manual Drawing

* Drag the mouse to create a panel

#### 3️⃣ Secondary Splitting

* Select a panel → "Split"
* Continue dividing it into nested panels

---

## 5. Core Features

---

### 5.1 Panel Selection

```ts
onClickPanel(panelId) {
  setSelected(panelId)
}
```

Rendering:

```ts
stroke = selected ? "blue" : "black"
```

---

### 5.2 AI Image Generation

#### Request Format

```ts
POST /generate

{
  prompt: string
  width: number
  height: number
}
```

#### Invocation Logic

```ts
async function generate(panel: Panel) {
  const res = await api.generate({
    prompt: panel.prompt,
    width: panel.width,
    height: panel.height
  })

  panel.image.original = res.url
}
```

---

### 5.3 Image Cropping (Key Feature)

#### Principles

* Do not modify the original image
* Only change the visible area

#### Rendering Logic

```ts
drawImage({
  image,
  cropX,
  cropY,
  cropWidth,
  cropHeight
})
```

---

### 5.4 Panel Spacing and Borders

```ts
panelStyle = {
  margin: panel.gap,
  borderWidth: panel.borderWidth,
  borderRadius: panel.borderRadius
}
```

---

### 5.5 Bubble System

#### Creating Bubbles

```ts
createBubble(type: "rect" | "circle")
```

#### Text Layout

##### Horizontal Text

```css
writing-mode: horizontal-tb;
```

##### Vertical Text (Essential for Manga)

```css
writing-mode: vertical-rl;
```

---

## 6. Rendering Layer (Konva)

### 6.1 Panel Rendering

```tsx
<Group>
  <Rect />
  <Image />
</Group>
```

---

### 6.2 Crop Implementation

```tsx
<Image
  image={img}
  crop={{
    x: crop.x,
    y: crop.y,
    width: crop.width,
    height: crop.height
  }}
/>
```

---

### 6.3 Bubbles

```tsx
<Group>
  <Rect | Circle />
  <Text />
</Group>
```

---

## 7. State Management (Zustand)

```ts
type Store = {
  project: Project

  selectedPanelId?: string

  selectPanel(id: string): void

  updatePanel(id: string, data: Partial<Panel>): void

  generateImage(id: string): Promise<void>
}
```

---

## 8. File Storage

```text
/project
  project.json
  /images
    panel_1.png
    panel_2.png
```

---

## 9. Potential Extensions

### 9.1 Advanced Layout

* Automatic manga panel templates
* Japanese-manga-style composition

---

### 9.2 AI Enhancements

* Inpainting (localized regeneration)
* ControlNet (pose control)

---

### 9.3 Export

* PNG (full page)
* PDF
* PSD (layered)

---

### 9.4 History

```ts
undo()
redo()
```

---

## 10. MVP Priorities

### P0 (Required)

* Canvas and panels
* Selection and Inspector
* AI generation
* Image display
* Basic cropping

---

### P1

* Bubbles
* Spacing and borders
* Vertical text

---

### P2

* Nested panels
* Export
* undo/redo

---

## 11. Codex Implementation Recommendations

Ask Codex to generate the code in the following order:

1. Initialize the React and Konva project
2. Implement Canvas and Panel rendering
3. Implement panel selection logic
4. Implement the right-side Inspector
5. Integrate the AI API
6. Implement the crop UI
7. Implement the bubble system

---

## 12. Prompt Example

```text
Manga panel, a young boy standing in the rain, cyberpunk style, highly detailed
```

---

## 13. Key Implementation Notes (for Codex)

```text
1. Cropping must be non-destructive (preserve the original)
2. Panel coordinates must be relative to the Canvas
3. Understand the difference between Konva Image cropping and scaling
4. Use CSS writing-mode for vertical text
5. State must be serializable (for saving)
```

---

If you want to continue, I can turn this document into:

* 👉 **A complete frontend code scaffold (ready to run)**
* 👉 **A core implementation of the Konva editor**
* 👉 **A more professional Figma-like interaction system**
* 👉 **A manga generation solution supporting LoRA and style consistency**

Just tell me the level of implementation detail you want to proceed with. 👍
