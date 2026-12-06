# Mugiwara Skip — Architecture & Signal Graph

```mermaid
flowchart TD
    subgraph Popup["Classy Luffy Popup (popup/)"]
        PHTML["popup.html + popup.css<br/>472x392 Obsidian/Gold Deck"]
        PRLX["parallax.js (WebGL Shader)<br/>assets/bg-removed.png + assets/tmp6ehrbdxa.png<br/>Multi-layer storm & grayscale depth parallax (no slider)"]
        PJS["popup.js<br/>Seal toggles, VLC deck, Tune"]
    end

    subgraph SW["Background Service Worker (src/background.js)"]
        BG["Cross-Frame Message Relay<br/>& Tab State Telemetry"]
    end

    subgraph Embed["Embed Iframe (all_frames: true — e.g. megaplay.buzz)"]
        MAIN["main.js<br/>Video observer & auto-skip loop"]
        SEG["segment-detector.js<br/>.jw-outro / .jw-intro / #FDD253"]
        VLC["vlc-controller.js<br/>Headless VLC Hotkeys (no overlays)"]
    end

    subgraph TopPage["Parent Anime Page (frameId: 0)"]
        NAV["episode-navigator.js<br/>.ctrl.forward.next / .episodes list"]
    end

    STORE[("chrome.storage.sync<br/>src/shared/settings.js")]

    PHTML --> PRLX
    PHTML --> PJS
    PJS <-->|sync settings| STORE
    MAIN <-->|sync settings| STORE

    MAIN --> SEG
    MAIN --> VLC
    MAIN -->|PLAYER_STATE| BG
    BG -->|GET_ACTIVE_STATE| PJS
    PJS -->|POPUP_COMMAND| BG -->|CMD_*| MAIN

    SEG -->|outro reached or N key| MAIN
    MAIN -->|NEXT_EPISODE / PREV_EPISODE| BG
    BG -->|EXEC_NEXT_EPISODE| NAV
```
