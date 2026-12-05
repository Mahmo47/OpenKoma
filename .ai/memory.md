OpenKoma Memory
2026-04-13 - Text color with recently used palette (incremental)
Text color

    BubbleNew additions textColorField
    Canvas editing area, page abbreviation preview, export results in the text color are changed to use bubble.textColor
    If the field is missing when the old item loads, it will automatically fall back to the default dark text #0f172a

Recently used color palettes

    InspectorPanel Added text attribute area:
        Font Color Selector
        Recently used color palette
    The palette retains up to 5 recent text colors and can be reused with one click
    Last color record saved in browser localStorage:
        The key: openkoma-recent-text-colors
    When loading the project, the existing text colors in the project are automatically merged into the recent color palette to facilitate the continued reuse.

Archive

    Upgrading the project document version number 6
    Recent use of color palettes is a local editor and preference does not write to project files; what is really written to the project is each text box of its own textColor

2026-04-07 - Return to Pure Local Editor, Removing External Service Capabilities
Current Positioning

    OpenKoma is now a pure local comics split-mirror editor, with only:
        Local image import
        Non-destructive manual cropping
        Multi-page editor
        Local Save / Load / Export
    No longer providing any external image service access capabilities, no require longer service configuration or authentication

Content removed

    Remove external service configuration status, toolbar entry, and health check buttons
    Delete raw diagrams, de-background, over-ringing related front-end calls and data structures
    Remove the mirror. prompt//negativePromptField
    The old FastAPI interface documentation is deprecated

Local resource constraints

    Only allow the import of local images as split-screen material
    Save the project only serializes the directory resources, blob:or data:Image references, no longer trying to grab remote images
    If the residual external chain image reference in the old project is referenced, it will be regarded as a non-material resource, and may indicate that it cannot be written when saving.

2026-04-07 - Service configuration changed to single baseUrl and added health check
Configuration method

    AiServiceConfig Converged as:
        baseUrl
        authorization
    ToolbarThe copy of the service entry is adjusted from "AI service" to "service configuration"
    Only reserved in the drawer:
        The Service URL
        Optional authentication
        Checking /healthzButton

Front End Request Agreement

    The front end no longer requires three interface URLs to be filled in separately, but from baseUrl Derived fixed endpoints:
        POST / Generate
        POST / remove-background
        POST / Upscale
        GET / Healthz
    AuthorizationWrite the request header as it is still; not sent for empty time
    Compatible with older versions: If the browser still retains three historical URLs, the new one will be automatically deduced as as possible. baseUrl

2026-04-07 - Remove the built-in backend and switch to direct external FastAPI
Structural adjustment

    Delete built-in server/index.jsLocal agent solution, front-end no longer dependent on Express
    AI capabilities are changed to browser direct access to external services:
        Birth chart
        Go to background
        Overshoot
    Added AiServiceConfig:
        generateUrl
        removeBackgroundUrl
        upscaleUrl
        authorization
    Authorization is saved only in the browser localStorage and does not write to the project file

Front-end call convention

    src/lib/api.ts is responsible for unifying requests for external AI interfaces
    Three successful responses are supported:
        Returns image/* binary directly
        JSON { url, naturalWidth?, naturalHeight? }
        JSON { imageBase64, mimeType?, naturalWidth?, naturalHeight? }
    Go to the background / Super Club converts the current split mirror image to base64 before submitting
    When the size of the image changes, the existing crop will be recalculated proportionally, and the current crop results will be kept as much as possible.

UI and Interaction

    Toolbar adds ‘AI Services’ configuration area to fill in three URLs and share authorization
    The InspectorPanel image area has been added:
        Go to background
        Over-the-point x2
    Manually cropping, de-background, and sharing the same external image link, no longer passing through the local backend

Save / Load

    Reserved directory mode:
        If the browser supports showDirectoryPicker, save it as project.json + history.log + images/*
    Add no directory permissions to fallback:
        Download a single .openkoma.json when saving
        Manually select .json when loading
        As much as possible, write the data URL inside the image.
    The previously unsaved project temp snapshot backend mechanism has been removed

Documentation

    Add docs/fastapi-api.md
    The document describes the three interface request bodies, response bodies, error formats, CORS requirements, and FastAPI type examples

2026-04-05 - Initial implementation (based on .ai/design.md)
Landed technology stack

    Front-end: React + TypeScript + Zustand + Konva + TailwindCSS
    Backend: Node.js + Express
    Storage: project/project.json + project/images/*

Key documents

    src/types.ts: Project/Canvas/Panel/Crop/Bubble Type Definition
    src/lib/store.ts: Zustand main state and action (distraction, bubbles, generation, cropping, saving/loading)
    src/components/CanvasEditor.tsx: Konva editor main canvas
    src/components/InspectorPanel.tsx: Right-hand property edit
    src/components/Toolbar.tsx: Top toolbar
    server/index.js: Local API Agents and Project IO

Current Function Coverage

    P0: Canvas + Panel, Select + Inspector, AI generation, image display, basic cropping
    P1: Bubble system, spacing/border, vertical text (using writing-mode: vertical-rl)
    Secondary cutting: After selecting the split mirror, cut into the sub-segment mirror according to the row
    Draw manually: Drag and create a split mirror in hand-drawn mode

AI generation implementation details

    Interface: POST /api/generate
    Default behavior: Generate a local SVG placeholder plot when AI_IMAGE_API_URL is not configured (available offline)
    Remote proxy: Configure AI_IMAGE_API_URL to forward prompt/negativePrompt/width/height
        Support for remote return URL or imageBase64
        Download/write to project/images and return the local accessible address /assets/images/...

Non-destructive cropping implementation

    panel.image.original Always keep the original path
    Crop parameters stored in panel.image.crop
    Konva Image.crop changes only the display window, does not change the original file

Known unrealized items

    undo/redo
    Export PNG/PDF/PSD
    Multiple selection and batch operation
    Category: Premium layout templates

Validation of results

    npm install is successful
    npm run build Successful

2026-04-05 - Additional amendments

    Change the build script to pure type-check:
        tsc -p tsconfig.app.json --noEmit && tsc -p tsconfig.node.json --noEmit && vite build
        Avoid producing vite.config.js/.d.ts and *.tsbuildinfo by-products
    Repair the minimum size logic of the hand-drawn splitter: drag and drop less than 24x24 No longer create split mirrors
    Fix secondary cutting fault tolerance: rows/cols forced minimum of 1, prompt copy to use safety value
    Remote URL resolve to new URL (body.url, "http://localhost"), compatible with relative path return

2026-04-05 - Added undo/redo and export

    State Management Adds a History Stack:
        HistoryPast: Project[]
        HistoryFuture: Project[]
        undo() and redo()
        Historical Maximum 80
    Most of the actions that modify the project are included in history (splitting, bubbles, cropping, generating graph results, etc.)
    Keyboard shortcuts:
        Cmd/Ctrl + Z undo
        Cmd/Ctrl + Shift + Z and Ctrl + Y
    Export implementation:
        CanvasEditor exposed exportPng() / exportPdf()
        Schedule Stage scaling to 1x before export, export by original size of the canvas to avoid current scaling magnification
        PDF Export PNG embedded single-page documents via jspdf
    Bubble text changed from DOM Html to Konva Text, ensuring that bubble text is included in the export plot

2026-04-05 - undo/redo changed to incremental history

    Relying on New: Fast-Json-patch
    Change the historical structure to an operational patch:
        historyPast: {forward: Operation[]; backward: Operation[] }[]
        historyFuture: {forward: Operation[]; backward: Operation[] }[]
    Additional acts:
        Calculate the forward patch by comparing (previous, next)
        Synchronize backward patch for undo
        undo Apply backward patch, redo Apply forward patch
    No longer written in history when there is no actual change (to avoid the history of empty operation pollution)
    The historical limit is still 80, and the behavior is consistent.

2026-04-05 - Global Splitter Style + Local Image Import Crop

    Toolbar adds “full-length mirror style”:
        One-click setting of whether all the split mirrors are rounded (corner switch + radius)
        One-click setting of all mirror border thickness
    Added store:
        setAllPanelsStyle({borderRadius, borderWidth })
        uploadLocalImageForPanel(id, file)
    Add a local image upload link:
        Front-end uploadLocalImage(file) -> POST /api/images/upload
        The server writes the original graph to project/images/* and returns /assets/images/...
    Added Inspector:
        After selecting the split mirror, you can "import local pictures"
        Open the Manual Cuts pop-up window: draw the box to select the reserved area
        Keep the non-sabotage process: The original path is still saved at panel.image.original, only modify panel.image.crop

2026-04-05 - 16 times size adsorption switch

    Toolbar New button: 16 times size
        After opening, drag/scaling forces the object width and height adsorption to a multiple of 16
    Added store status:
        snapSizeTo16: boolean
        toggleSnapSizeTo16 (enabled?)
    CanvasEditor behavior update:
        Multiples of the width and height adsorption to 16 at split mirrors and bubbles onTransformEnd
        Transformer.boundBoxFunc Real-time adsorbs size after switch is turned on
        flipEnabled closes to avoid flipping resulting in adsorption anomaly

2026-04-05 - Local pictures show anti-stretching + fixed proportion cropping

    The split-mirror image display is replaced by an equal ratio cover rendering:
        CanvasEditor/PanelImageLayer Calculate scaling based on crop source size or original size
        When displayed, the image is no longer directly stretched by the width and height of the sub-mirror.
        Cut the outflow zone with Group clip to ensure that the screen is filled and not deformed
    Visual crop to lock the split mirror ratio:
        The cropping frame ratio is fixed to the proportion of available areas within the sub-mirror (width - 2*gap): (height - 2*gap))
        Maintains this ratio continuously when dragging and dropping the box and automatically shrinks/constrains within the image boundary
        The existing cropping will be normalized to the target ratio first, and the initial cropping will be generated in the center.
        The "maximum area of the matching ratio" in the pop-up window also follows a fixed ratio.

2026-04-05 - Manual cropping interactive upgrade + external size change automatic cropping

    Manual crop interaction is upgraded from "Box Selection Draw" to "Direct Editing Cut Box":
        Drag and drop the crop box inside: Move the crop box position
        Drag and drop the crop four edges: Scale the cropping frame
        Crop frame ratio is always locked to the proportion of available areas within the split mirror (free stretching is not allowed)
        Interactions are based on Pointer Events + pointer capture, which supports continuous drag/touch
    Automatic cropping when the external dimensions of the split mirror change (keep the center priority):
        Detects changes in the proportion of the reslicor when the updatePanel triggers replacePanel (caused by a wide height or gap)
        If the ratio changes and the crop parameters exist, automatically normalize the old cropping frame to the new proportion
        Automatic cropping as much as possible to keep the original cutting center unchanged, and then border constraints
    Repairing the Border:
        Change the x/y constraint in setPanelCrop to naturalSize - cropSize
        Avoid writing cropped boxes that exceed the original map boundaries

2026-04-05 - Multipage Management Sidebar + PDF Exported in Page Order

    The data model is expanded from single page to multi-page:
        Project instead of pages: ProjectPage[] + activePageId
        Added ProjectPage type, in-page independent storage of canvas/panels/bubbles
    Add a new page to the store:
        setActivePage(id) (Switch the UI only, not history)
        addPage() / deletePage(id) / movePage(id, "up" | "down") (incremental history)
        Add getActivePage(project) to read the current page
    LoadProject Compatible with old project structure:
        Previous versions of canvas/panels/bubbles are automatically normalized to single pages
        Multi-page projects will check activePageId, and fall back to the first page when abnormal.
    UI adds the left page preview bar PageSidebar:
        Page thumbnail preview
        Click to switch page
        Added / Delete / Move Up/Down
    Export behavior update:
        PNG: Export the current page
        PDF: Page-by-page export in the order of project.pages, automatically switch active page screenshots and restore the original active page after completion
    The relevant panels and toolbars are all cut to the "current active page" semantics (Canvas/Inspector/Toolbar/Footer).
    This round of restoration:
        TS Errors Caused by the optional type of activePageId in normalizeLoadedProject
        npm run build has been approved

2026-04-05 - Fix left page preview blank

    Problem showing:
        After the content of the page is edited, the left-hand abbreviation preview appears as blank/insufficient information in some scenes
    Roots:
        The first version of the sidebar preview simplifies DOM box drawing, showing only the basic outline, not including real split-screen images and cropping results
        Visually close to blank on the page with no obvious borders + image content
    Repair program:
        PageSidebar's PageMiniPreview changed to Konva Real-time Abbreviation Rendering
        The thumbnail rendering path contains:
            Split-rimmed border and rounded corners
            Local import/AI images (with crop + scale rules)
            Bubble shape and text (with vertical text)
        Preview Scale up by canvas using Stage + Layer to ensure timely synchronization of visible content after editing
    Verification:
        npm run build

2026-04-05 - Professional comic book editor style refactoring (UI)

    Global Vision System Upgrade:
        src/index.css Create a unified theme variable (background, panel, line, text, accent color)
        Adds studio-* generic style classes (surface/input/select/textarea/button/chip/workspace)
        Page background changed to multi-layer gradient + fine grid texture, scrolling bar and interactive transition unified
    Main framework and top tool area:
        src/App.tsx Main layout changed to professional editor three-column structure (page bar / canvas area / inspector)
        src/components/Toolbar.tsx instead of the grouping console style, preserving the original functional logic
    Three areas in this round:
        src/components/PageSidebar.tsx:
            The page bar is changed to "Filmatic card" vision, the activity page is highlighted, and the information level is clearer.
            Thumbnail container strengthens borders and shadows, page action buttons unified to studio-btn
        src/components/CanvasEditor.tsx:
            Canvas area changed to "workbench" style, top state chip display canvas size / hand-painted mode / 16 times adsorption
            Unified vision of the zoom bar, canvas bearing layer, and shadow without changing the drag/scaling/export logic
        src/components/InspectorPanel.tsx:
            Splitting/bubble/cooking module unified for card partitioning, control switch to studio-* style
            The clipping window is upgraded to an editory vision, and the button level (main operation/dangerous operation) is clear
    Verification:
        npm run build

2026-04-05 - Top toolbar changed to single line + vertical drawer

    src/components/Toolbar.tsx Interactive adjustment:
        The top is changed to a single-line compact bar by default, compressing the vertical space footprint of the main editing area
        Common operations (project name, cancellation/redo, save/load, PNG/PDF) are kept in a single line
        Add the "Explore Tool / Retract Tool" button and pop up the Stick Tool drawer on the right after clicking
    Up to the drawer:
        The original canvas settings, split-screen layout, batch style, object and export function are all retained
        Displays longitudinal group cards so that complete editing does not take up the top height
    Notifications are displayed:
        Notice changed to a suspension prompt, no longer forced to occupy the second line of the top column
    Verification:
        npm run build

2026-04-05 - Tool drawer visibility repair (change to fixed right drawer)

    Question:
        The top column "Expand Tool" can't see the content after clicking in some scenes (the panel is overwritten by the main editing area level)
    Adjustments:
        Toolbar's tool panel changes from absolute drop-down in the top column to fixed right drawer
        Full-screen translucent mask when the drawer is turned on, click on the mask to close
        Adds Esc Quick Shutdown Logic
        The top bar increases the level (z-20) to avoid being overwritten by the work area.
    Result:
        Maintain a "default single-line" compact layout while keeping the drawer open and visible
    Verification:
        npm run build

2026-04-05 - Toolbar changed to "Classification button -> Single category expansion"

    Objectives of interactive transformation:
        The top bar keeps one rows compact while allowing each tool category to unfold independently, avoiding a display of all tools at once
    src/components/Toolbar.tsx Adjustments:
        Additions to the activeCategory (canvas/layout/style/objects/export)
        Add a category button group to the top bar: one button per category, click to expand only the category
        Click the same category button again to close; Esc or click on the mask can also be closed
        The right-hand fixed drawer title changes with the current category
    Category split:
        Objects and Exports Split into two separate classes from the original Objects and Exports
        The Export category provides:
            Export PNG (current page)
            Export PDF (all pages)
    Verification:
        npm run build

2026-04-05 - Notification message is moving to the bottom of the column

    Requirements:
        Hints such as "Unscheduled", "Project Loading Completed" are displayed in the middle of the bottom state bar
    Achieved:
        src/App.tsx
            The bottom bar is adjusted from left and right flex to three-segment grid (left/middle notification/right)
            Read the notice from the store, in the middle zone center
        src/components/Toolbar.tsx
            Remove the top levitation notice prompt to avoid duplicate and location conflicts
    Effect:
        All status prompts are unified in the bottom bar, and the vision is more stable
    Verification:
        npm run build

2026-04-05 - Bottom column message bar fixed width + left alignment + history

    Requirements:
        The bottom column message bar width is fixed
        Message text left-aligned display
        Click the message bar to expand history up
    Achieved:
        src/App.tsx
            Adds noticeHistory (up to 60 articles) and historyOpen status
            Record a history with each notice change (with HH:MM:SS time)
            The bottom column message is changed to a fixed-width button (w-[280px] sm:w-[360px] lg:w-[440px])
            The current message text is displayed with left-aligned + truncated display
            The history panel is positioned with bottom-full and expands upwards after clicking
            Add "click on external closure" and Esc close the history panel
    Effect:
        Keep the bottom bar layout stable, not due to the length of the message
        Quickly view recent notifications without affecting the main edit area space
    Verification:
        npm run build

2026-04-05 - Each time the modification of the message + undo/redo pointing to the specific action

    Requirements:
        Each project modification is given corresponding prompt message
        Revocation/redo prompt to clarify "What step is done by revocation/redo"
    Achieved:
        src/lib/store.ts
            HistoryEntry Adds a message field to record the action description of the change
            WithHistory adds message input and writes automatically when history is successfully written
            undo/redo prompt to read:
                Cancelled: <Motion Message>
                Re-doing: <Motion News>
            Add a clear message for all actions that modify the project (name, canvas size, paging, sharding/bubble additions, cropping, diagrams, AI sketches, etc.)
            Add the patch description function:
                describePanelPatch: Output split-view modification by change type
                describeBubblePatch: Output bubble modification message by type of change
    Effect:
        Every actual change will immediately enter the bottom column message and history
        Revocation/redoing is no longer a generalization prompt, but can be traced back to specific actions
    Verification:
        npm run build

2026-04-05 - Mirror image and rounded border fit rendering

    Question:
        There is a visible gap between the image after the import and the mirror border, and the edge fit under the rounded corner scene is insufficient.
    Cause of Positioning:
        The picture shows the area by gap internal contraction
        The old version of the clipping area is rectangular, and the corners under the rounded border do not fit
    Achieved:
        src/components/CanvasEditor.tsx
            PanelImageLayer clip from rectangle to rounded path crop (radius based on borderRadius - gap)
            Retrospective rendering level changed to: Background Fill -> Picture -> Bordering (border at the top)
        src/components/PageSidebar.tsx
            Abbreviate preview synchronizes the same set of rounded corners cropping and border hierarchy to ensure that the preview is consistent with the main canvas
    Effect:
        The visual fit of the picture and the rounded bezel is significantly improved
        The border is no longer covered by the picture, and the edge display is more stable
    Verification:
        npm run build

2026-04-05 - Default split-split fallout gap/radius set zero + click blank unchecked

    Requirements:
        The default gap and radius are 0.
        Click on the blank area of the canvas after the split mirror (not belonging to any box) should be unchecked
    Achieved:
        src/lib/project.ts
            DEFAULT_PANEL_STYLE Adjusted to: borderRadius: 0, gap: 0
            The default gap for the new splitter created by the grid segmentation is changed from 10 to 0
        src/components/Toolbar.tsx
            The initial state of the batch style is changed to allRounded=false, allRadius=0.
            Page sample synchronization does not return 0 radius to 14
        src/components/CanvasEditor.tsx
            The blank click is changed to "as long as it is not a split-mirror/bubble/Transformer control is considered blank"
            When you click on Blank:
                Start box selection in hand-drawn mode
                Perform clearSelection() in non-hand-drawn mode
            Add name tags for split mirrors, bubbles, Transformers to ensure stable hit determination
    Verification:
        npm run build

2026-04-05 - New project archive (layout + memory + recoverable revocable redo)

    Objectives:
        Save not only the layout, but also preserves the "editorial memory" (message history) and incremental historical patches when saving
        After the project is loaded, the undo/redo capability can be restored and the bottom bar message and history can be synchronized.
    Archive format upgrade (v2):
        format: "openkoma-project"
        The version: 2
        layout: Current project layout JSON (multi-page)
        history.past / history.future: History of incremental patches (for undo/redo)
        Memories: Message history (including time and timestamps)
    Key realizations:
        src/lib/store.ts
            Adds noticeHistory to the global store, and message history is no longer temporarily maintained by the app
            Adds a unified message record aid function, and all notice updates are written to noticeHistory
            withHistory Uniformly writes incremental history and corresponding messages, undo/redo also records and persists
            SaveProject Save the v2 document (layout + history + memory)
            LoadProject supports two types of inputs:
                v2 Archiving: Restore Layout + undo/redo History + Message History
                Old layout files: Compatible with "Old items do not contain recoverable edit memory"
            Loading the completed message will specify the number of recovers (undo/redo/number of message bars)
        src/App.tsx
            Removes in-component noticeHistory Local Status and Collection Logic
            Directly consume the noticeHistory in the store, and the history panel is instantly visible after loading
        src/lib/api.ts
            Replace the saveProject/loadProject parameter with unknown, version parsed by store
    Verification:
        npm run build

2026-04-05 - Project save/loaded to path selection (incremental)

    Objectives:
        When you click "Save Item", if you do not currently have a bound project path, then pop up the path selection first.
        When you click "Load Project", always pop up the path selection
        If you are currently in a loaded/saved project, save the file to update the project directly again and do not repeat the pop-up window
    Achieved:
        src/lib/store.ts
            Added directory handle status:
                Project DirectoryHandle
                project DirectoryName
            New project asset mapping and temporary URL management:
                assetRefMap
                transientObjectUrls
            Adds a directory read/write process (based on showDirectoryPicker):
                Save to <select directory>/project.json
                Read from <select directory>/project.json when loading
            SaveProject Behavior Adjustments:
                There is a directory handle: directly save
                No directory handle: first populate the directory selection, and then save
            LoadProject Behavior Adjustments:
                Each load first pops the directory selection, and then read the project
            Reserve the backup logic that does not support directory selection environment:
                Back to the original backend /api/project/save and /api/project/load
            Added image asset materialization logic:
                When saved, write image.original as a relative path in the project directory (such as images/...)
                Restore the relative path to a displayable blob: URL at load and maintain the mapping
                Recycle old temporary blob: URLs when switching to load items to avoid leaks
    Archived version:
        PROJECT_FILE_VERSION Upgrade to 3
    Verification:
        npm run build

2026-04-05 - Added "Save as" + unsaved items settled to project/temp

    Objectives:
        Add the "Save as" button
        New/unsaved items are unified first in the default directory project/temp/<projectId>
        After officially saving to the target path, clean up the temporary item from temp (equivalent to "moving past")
    Front-end changes:
        src/components/Toolbar.tsx
            Add the Save as a button to the top bar and call saveProjectAs
        src/lib/store.ts
            Store Added Action: saveProjectAs()
            Pull out the unified save flow runSaveProjectFlow:
                saveProject: There is a path of direct, no path bullet directory selection
                saveProjectAs: Compulsory Bomb Catalog Selection
            Unsaved items automatically use project.id as a temporary scope ID