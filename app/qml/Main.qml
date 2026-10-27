pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

ApplicationWindow {
    id: root
    visible: true
    width: 1440
    height: 940
    minimumWidth: 1050
    minimumHeight: 700
    flags: Qt.Window | Qt.FramelessWindowHint
    title: "Auraboros · 0.0.1"
    font.family: root.workspaceFont
    color: "#050505"
    palette.window: "#050505"
    palette.base: "#0c0c0c"
    palette.text: "#d0d0d0"
    palette.buttonText: "#c0c0c0"
    palette.highlight: "#363636"
    palette.highlightedText: "#ffffff"
    property var aiController: ai
    readonly property var aiData: aiController && aiController.data ? aiController.data : ({
                                                                                               providers:
                                                                                                   [],
                                                                                               selectedProvider:
                                                                                               "",
                                                                                               selectedModel:
                                                                                               "",
                                                                                               busy: false,
                                                                                               operation:
                                                                                               "",
                                                                                               auth: {},
                                                                                               connected:
                                                                                               false,
                                                                                               verified: false,
                                                                                               pricingConfirmationRequired:
                                                                                               false,
                                                                                               webAccess:
                                                                                               {},
                                                                                               paidConfirmation:
                                                                                               {}
                                                                                           })
    readonly property var aiStream: aiController && aiController.stream ? aiController.stream : ({})
    property var workspaceController: workspace
    readonly property string workspaceFont: workspaceController ? workspaceController.font :
                                                                  "JetBrainsMono Nerd Font"
    readonly property var workspaceKnowledge: workspaceController && workspaceController.knowledge
                                              ? workspaceController.knowledge : ({
                                                                                     concepts: [],
                                                                                     relations: [],
                                                                                     camera: {
                                                                                         x: 0,
                                                                                         y: 0,
                                                                                         zoom: 1
                                                                                     },
                                                                                     pending: 0,
                                                                                     error: ""
                                                                                 })
    property var workspaceState: workspaceController && workspaceController.data
                                 ? workspaceController.data : ({
                                                                   spaces: [],
                                                                   courses: [],
                                                                   active: "",
                                                                   onboarded: true,
                                                                   collapsed: false
                                                               })
    property var current: workspaceState.spaces.find(s => s.id === workspaceState.active) || null
    property string section: !workspaceState.onboarded ? "welcome" : (current ? "space" : "courses")
    property bool sidebarCollapsed: workspaceState.collapsed
    property string selectedNode: ""
    property real zoom: 0.85
    property real panX: 145
    property real panY: 100
    property bool restoring: false
    property bool spaceHeld: false
    property int topZ: 1
    property string toastText: ""
    property string activeId: ""
    function lessonsForCourse(courseId) {
        let course = workspaceState.courses.find(c => c.id === courseId);
        return course ? (course.lessonOrder || []).map(id => workspaceState.spaces.find(s => s.id
                                                                                             === id)).filter(
                            s => s) : [];
    }
    function redraw() {
        if (edges)
            edges.requestPaint();
    }
    function saveCamera() {
        if (workspaceController && !restoring && current)
            workspaceController.camera(panX, panY, zoom);
    }
    function restoreCamera() {
        if (!current || activeId === current.id) {
            redraw();
            return;
        }
        restoring = true;
        panX = current.camera.x;
        panY = current.camera.y;
        zoom = current.camera.zoom;
        activeId = current.id;
        selectedNode = "";
        restoring = false;
        Qt.callLater(redraw);
    }
    function zoomAt(px, py, next) {
        next = Math.max(0.25, Math.min(1.8, next));
        let wx = (px - panX) / zoom, wy = (py - panY) / zoom;
        panX = px - wx * next;
        panY = py - wy * next;
        zoom = next;
        saveCamera();
    }
    function cardAt(index: int): NodeCard {
        return cards.itemAt(index) as NodeCard;
    }
    function fitAll() {
        if (!current || !current.nodes.length)
            return;
        let minX = 1e9, minY = 1e9, maxX = -1e9, maxY = -1e9;
        for (let i = 0; i < cards.count; ++i) {
            let c = root.cardAt(i);
            if (!c)
                continue;
            minX = Math.min(minX, c.x);
            minY = Math.min(minY, c.y);
            maxX = Math.max(maxX, c.x + c.width);
            maxY = Math.max(maxY, c.y + c.height);
        }
        zoom = Math.max(0.25, Math.min((viewport.width - 180) / (maxX - minX), (viewport.height
                                                                                - 220) / (maxY
                                                                                          - minY), 1.1));
        panX = (viewport.width - (maxX - minX) * zoom) / 2 - minX * zoom;
        panY = (viewport.height - (maxY - minY) * zoom) / 2 - minY * zoom;
        saveCamera();
    }
    function spaceBlocks() {
        if (!workspaceController)
            return;
        // Keep connected text islands readable when content or typography grows.
        for (let pass = 0; pass < cards.count; ++pass) {
            let moved = false;
            for (let i = 0; i < cards.count; ++i) {
                let c = root.cardAt(i);
                if (!c || !c.node.parent)
                    continue;
                for (let j = 0; j < cards.count; ++j) {
                    let p = root.cardAt(j);
                    if (!p || p.node.id !== c.node.parent)
                        continue;
                    if (Math.abs(c.x - p.x) < p.width && c.y >= p.y && c.y < p.y + p.height + 88) {
                        c.y = p.y + p.height + 88;
                        workspaceController.move(c.node.id, c.x, c.y);
                        moved = true;
                    }
                    break;
                }
            }
            if (!moved)
                break;
        }
        redraw();
    }
    onPanXChanged: redraw()
    onPanYChanged: redraw()
    onZoomChanged: redraw()
    onCurrentChanged: Qt.callLater(restoreCamera)
    onActiveChanged: if (!active)
                         spaceHeld = false
    Component.onCompleted: Qt.callLater(restoreCamera)
    Connections {
        target: root.workspaceController
        function onNotice(message) {
            root.toastText = message;
            toastTimer.restart();
        }
        function onChanged() {
            Qt.callLater(root.redraw);
        }
    }
    Connections {
        target: root.aiController
        function onNavigate(page) {
            root.section = page;
        }
        function onFocusNode(nodeId) {
            Qt.callLater(function () {
                if (root.section !== "space")
                    return;
                root.spaceBlocks();
                for (let i = 0; i < cards.count; ++i) {
                    let c = root.cardAt(i);
                    if (c && c.node.id === nodeId) {
                        root.panX = viewport.width * 0.35 - c.x * root.zoom;
                        root.panY = viewport.height * 0.23 - c.y * root.zoom;
                        root.selectedNode = nodeId;
                        root.saveCamera();
                        break;
                    }
                }
            });
        }
    }
    Timer {
        id: toastTimer
        interval: 6500
        onTriggered: root.toastText = ""
    }
    Timer {
        id: spacingTimer
        interval: 20
        onTriggered: root.spaceBlocks()
    }
    Shortcut {
        sequence: "Ctrl+0"
        onActivated: root.fitAll()
    }
    Shortcut {
        sequence: "Ctrl+="
        onActivated: root.zoomAt(viewport.width / 2, viewport.height / 2, root.zoom * 1.15)
    }
    Shortcut {
        sequence: "Ctrl+-"
        onActivated: root.zoomAt(viewport.width / 2, viewport.height / 2, root.zoom / 1.15)
    }

    Item {
        id: titlebar
        anchors.top: parent.top
        width: parent.width
        height: 34
        MouseArea {
            anchors.fill: parent
            onPressed: root.startSystemMove()
            onDoubleClicked: root.visibility === Window.Maximized ? root.showNormal() :
                                                                    root.showMaximized()
        }
        Text {
            font.family: root.workspaceFont
            x: 27
            anchors.verticalCenter: parent.verticalCenter
            text: "A U R A B O R O S"
            color: "#555555"
            font.pixelSize: 9
        }
        Row {
            anchors.right: parent.right
            anchors.rightMargin: 8
            ActionButton {
                objectName: "window-minimize"
                width: 38
                height: 30
                text: "−"
                onClicked: root.showMinimized()
            }
            ActionButton {
                objectName: "window-maximize"
                width: 38
                height: 30
                text: "□"
                onClicked: root.visibility === Window.Maximized ? root.showNormal() :
                                                                  root.showMaximized()
            }
            ActionButton {
                objectName: "window-close"
                width: 38
                height: 30
                text: "×"
                onClicked: root.close()
            }
        }
    }
    Item {
        id: sidebar
        property bool collapsed: root.sidebarCollapsed
        function activateSpace(spaceId) {
            root.workspaceController.activate(spaceId);
            root.section = "space";
        }
        visible: root.section !== "welcome"
        anchors.left: parent.left
        anchors.top: titlebar.bottom
        anchors.bottom: parent.bottom
        width: root.sidebarCollapsed ? 66 : 216
        Column {
            x: 26
            y: 34
            width: parent.width - 46
            spacing: 9
            Item {
                width: parent.width
                height: 72
                Text {
                    font.family: root.workspaceFont
                    text: "◎"
                    color: "#e4e4e4"
                    font.pixelSize: 29
                }
                Text {
                    font.family: root.workspaceFont
                    visible: !root.sidebarCollapsed
                    x: 42
                    y: 5
                    text: "auraboros"
                    color: "#e1e1e1"
                    font.pixelSize: 17
                    font.weight: Font.Medium
                }
                Text {
                    font.family: root.workspaceFont
                    visible: !root.sidebarCollapsed
                    x: 43
                    y: 31
                    text: "learning, unbound"
                    color: "#606060"
                    font.pixelSize: 8
                }
                MouseArea {
                    anchors.fill: parent
                    cursorShape: Qt.PointingHandCursor
                    onClicked: {
                        root.sidebarCollapsed = !root.sidebarCollapsed;
                        root.workspaceController.collapse(root.sidebarCollapsed);
                    }
                }
            }
            Repeater {
                model: [
                    {
                        label: "Мои курсы",
                        icon: "▤",
                        page: "courses"
                    },
                    {
                        label: "Конструктор",
                        icon: "+",
                        page: "builder"
                    },
                    {
                        label: "Граф знаний",
                        icon: "⌘",
                        page: "knowledge"
                    }
                ]
                delegate: Item {
                    id: navigationEntry
                    objectName: "navigate-" + modelData.page
                    required property var modelData
                    property bool chosen: root.section === modelData.page || (root.section === "space"
                                                                              && modelData.page
                                                                              === "courses")
                    width: parent.width
                    height: 43
                    Text {
                        font.family: root.workspaceFont
                        x: 0
                        anchors.verticalCenter: parent.verticalCenter
                        text: modelData.icon
                        color: parent.chosen ? "#dedede" : "#606060"
                        font.pixelSize: 17
                    }
                    Text {
                        font.family: root.workspaceFont
                        visible: !root.sidebarCollapsed
                        x: 29
                        anchors.verticalCenter: parent.verticalCenter
                        text: modelData.label
                        color: parent.chosen || navMouse.containsMouse ? "#dddddd" : "#747474"
                        font.pixelSize: 12
                    }
                    MouseArea {
                        id: navMouse
                        anchors.fill: parent
                        hoverEnabled: true
                        cursorShape: Qt.PointingHandCursor
                        onClicked: root.section = modelData.page
                    }
                }
            }
            Item {
                width: 1
                height: 37
            }
            Text {
                font.family: root.workspaceFont
                visible: !root.sidebarCollapsed
                text: "ТЕКУЩИЙ КУРС"
                color: "#505050"
                font.pixelSize: 8
                font.letterSpacing: 1.2
                bottomPadding: 10
            }
            Text {
                font.family: root.workspaceFont
                visible: !root.sidebarCollapsed
                width: parent.width
                text: root.current ? (root.workspaceState.courses.find(c => c.id
                                                                            === root.current.course)
                                      || {}).title || "" : ""
                color: "#afafaf"
                font.pixelSize: 12
                wrapMode: Text.WordWrap
                lineHeight: 1.5
                bottomPadding: 8
            }
            Repeater {
                model: root.current ? root.lessonsForCourse(root.current.course) : []
                delegate: ActionButton {
                    id: courseNavigationEntry
                    required property var modelData
                    width: parent.width
                    text: sidebar.collapsed ? "·" : (modelData.skipped ? "↷ " : "")
                                              + modelData.title

                    quiet: true
                    font.pixelSize: 10
                    onClicked: sidebar.activateSpace(modelData.id)
                }
            }
            Text {
                font.family: root.workspaceFont
                visible: !root.sidebarCollapsed && root.current && root.workspaceState.spaces.some(
                             s => s.course === root.current.course && s.sublesson)
                text: "СУБ-УРОКИ"
                color: "#505050"
                font.pixelSize: 8
                font.letterSpacing: 1.2
                topPadding: 24
            }
            Repeater {
                model: root.current ? root.workspaceState.spaces.filter(s => s.course
                                                                             === root.current.course
                                                                             && s.sublesson) : []
                delegate: ActionButton {
                    id: lessonNavigationEntry
                    required property var modelData
                    width: parent.width
                    text: sidebar.collapsed ? "↳" : "↳ " + modelData.title
                    quiet: true
                    font.pixelSize: 10
                    onClicked: sidebar.activateSpace(modelData.id)
                }
            }
        }
        Column {
            x: 26
            width: parent.width - 46
            anchors.bottom: parent.bottom
            anchors.bottomMargin: 27
            spacing: 13
            ActionButton {
                width: parent.width
                text: root.sidebarCollapsed ? "S" : "Настройки"
                quiet: true
                onClicked: {
                    root.section = "settings";
                    if (!root.aiData.busy)
                        root.aiController.refresh();
                }
            }
            Text {
                font.family: root.workspaceFont
                visible: !root.sidebarCollapsed
                text: "НА ЭТОМ УСТРОЙСТВЕ"
                color: "#565656"
                font.pixelSize: 8
                font.letterSpacing: 0.8
            }
            Text {
                font.family: root.workspaceFont
                visible: !root.sidebarCollapsed
                text: "0.0.1 / local alpha"
                color: "#424242"
                font.pixelSize: 8
            }
        }
    }
    Item {
        id: mainArea
        anchors.left: root.section === "welcome" ? parent.left : sidebar.right
        anchors.right: parent.right
        anchors.top: titlebar.bottom
        anchors.bottom: parent.bottom
        Item {
            id: tabsBar
            height: root.section === "welcome" ? 0 : 48
            width: parent.width
            visible: root.section !== "welcome"
            Flickable {
                anchors.left: parent.left
                anchors.right: newSpaceButton.left
                height: parent.height
                contentWidth: tabsRow.width
                clip: true
                boundsBehavior: Flickable.StopAtBounds
                Row {
                    id: tabsRow
                    height: parent.height
                    Repeater {
                        model: root.workspaceState.spaces.filter(s => s.open !== false)
                        delegate: Item {
                            id: tabEntry
                            required property var modelData
                            property bool chosen: root.workspaceState.active === modelData.id
                                                  && root.section === "space"
                            width: Math.min(295, tabLabel.implicitWidth + 56)
                            height: 48
                            Rectangle {
                                x: 23
                                width: 3
                                height: 3
                                radius: 1.5
                                anchors.verticalCenter: parent.verticalCenter
                                visible: parent.chosen
                                color: "#e0e0e0"
                            }
                            Text {
                                id: tabLabel
                                font.family: root.workspaceFont
                                x: 36
                                width: parent.width - 79
                                elide: Text.ElideRight
                                anchors.verticalCenter: parent.verticalCenter
                                text: (modelData.sublesson ? "↳ " : "") + modelData.title
                                color: parent.chosen ? "#cccccc" : "#575757"
                                font.pixelSize: 10
                            }
                            MouseArea {
                                anchors.fill: parent
                                cursorShape: Qt.PointingHandCursor
                                onClicked: {
                                    root.workspaceController.activate(modelData.id);
                                    root.section = "space";
                                }
                            }
                            ActionButton {
                                width: 25
                                anchors.right: parent.right
                                anchors.verticalCenter: parent.verticalCenter
                                text: "×"
                                quiet: true
                                onClicked: root.workspaceController.closeSpace(modelData.id)
                            }
                        }
                    }
                }
            }
            ActionButton {
                id: newSpaceButton
                anchors.right: parent.right
                anchors.rightMargin: 24
                anchors.verticalCenter: parent.verticalCenter
                text: "+"
                quiet: true
                onClicked: root.section = "courses"
            }
        }
        Item {
            id: viewport
            objectName: "viewport"
            visible: root.section === "space"
            anchors.top: tabsBar.bottom
            anchors.bottom: parent.bottom
            width: parent.width
            clip: true
            focus: true
            Keys.onPressed: event => {
                if (event.key === Qt.Key_Space && !event.isAutoRepeat) {
                    root.spaceHeld = true;
                    event.accepted = true;
                }
            }
            Keys.onReleased: event => {
                if (event.key === Qt.Key_Space && !event.isAutoRepeat) {
                    root.spaceHeld = false;
                    event.accepted = true;
                }
            }
            onVisibleChanged: if (visible)
                                  forceActiveFocus()
            Canvas {
                id: stars
                anchors.fill: parent
                onWidthChanged: requestPaint()
                onHeightChanged: requestPaint()
                Connections {
                    target: root
                    function onPanXChanged() {
                        stars.requestPaint();
                    }
                    function onPanYChanged() {
                        stars.requestPaint();
                    }
                    function onZoomChanged() {
                        stars.requestPaint();
                    }
                }
                onPaint: {
                    let ctx = getContext("2d");
                    ctx.reset();
                    ctx.clearRect(0, 0, width, height);
                    let step = 160 * root.zoom;
                    let ox = ((root.panX % step) + step) % step, oy = ((root.panY % step) + step)
                                                                 % step;


                    ctx.fillStyle = "#252525";
                    for (let x = ox - step; x < width; x += step)
                        for (let y = oy - step; y < height; y += step) {
                            let shift = Math.sin(Math.floor((x - root.panX) / step) * 13 + Math.floor((
                                                                                                          y - root.panY)
                                                                                                      / step) * 7);
                            ctx.beginPath();
                            ctx.arc(x + step * 0.35 * shift, y + step * 0.25 * shift, 0.65, 0,
                                    6.283);
                            ctx.fill();
                        }
                }
            }
            MouseArea {
                anchors.fill: parent
                acceptedButtons: Qt.LeftButton | Qt.MiddleButton
                cursorShape: pressed ? Qt.ClosedHandCursor : Qt.OpenHandCursor
                property real startX: 0
                property real startY: 0
                onPressed: mouse => {
                    viewport.forceActiveFocus();
                    startX = mouse.x - root.panX;
                    startY = mouse.y - root.panY;
                    root.selectedNode = "";
                }
                onPositionChanged: mouse => {
                    if (pressed) {
                        root.panX = mouse.x - startX;
                        root.panY = mouse.y - startY;
                    }
                }
                onReleased: root.saveCamera()
            }
            Canvas {
                id: edges
                anchors.fill: parent
                onWidthChanged: requestPaint()
                onHeightChanged: requestPaint()
                onPaint: {
                    let ctx = getContext("2d");
                    ctx.reset();
                    ctx.clearRect(0, 0, width, height);
                    ctx.translate(root.panX, root.panY);
                    ctx.scale(root.zoom, root.zoom);
                    ctx.lineWidth = 1 / root.zoom;
                    for (let i = 0; i < cards.count; ++i) {
                        let c = root.cardAt(i);
                        if (!c || !c.node.parent)
                            continue;
                        let p = null;
                        for (let j = 0; j < cards.count; ++j) {
                            let item = root.cardAt(j);
                            if (item && item.node.id === c.node.parent) {
                                p = item;
                                break;
                            }
                        }
                        if (!p)
                            continue;
                        let side = c.x > p.x + 300;
                        let x1 = p.x + (side ? p.width : p.width / 2), y1 = p.y + (side ? 39 :
                                                                                          p.height);
                        let x2 = c.x + (side ? 0 : c.width / 2), y2 = c.y + (side ? 39 : 0);
                        ctx.strokeStyle = root.selectedNode === c.node.id || root.selectedNode
                                === p.node.id ? "#5b5b5b" : "#292929";
                        ctx.beginPath();
                        ctx.moveTo(x1, y1);
                        if (side) {
                            let bend = Math.min(55, Math.abs(x2 - x1) * 0.45);
                            ctx.bezierCurveTo(x1 + bend, y1, x2 - bend, y2, x2, y2);
                        } else
                            ctx.bezierCurveTo(x1, y1 + 45, x2, y2 - 45, x2, y2);
                        ctx.stroke();
                    }
                }
                Connections {
                    target: root
                    function onSelectedNodeChanged() {
                        root.redraw();
                    }
                }
            }
            Item {
                id: world
                x: root.panX
                y: root.panY
                scale: root.zoom
                transformOrigin: Item.TopLeft
                width: 1
                height: 1
                Repeater {
                    id: cards
                    model: root.current ? root.current.nodes : []
                    NodeCard {
                        required property var modelData
                        node: modelData
                        board: root
                    }
                    onItemAdded: {
                        Qt.callLater(root.redraw);
                        spacingTimer.restart();
                    }
                }
            }
            WheelHandler {
                target: null
                onWheel: event => root.zoomAt(event.x, event.y, root.zoom * Math.pow(1.0015,
                                                                                     event.angleDelta.y))
            }
            MouseArea {
                anchors.fill: parent
                z: 100
                enabled: root.spaceHeld
                acceptedButtons: Qt.LeftButton | Qt.MiddleButton
                cursorShape: pressed ? Qt.ClosedHandCursor : Qt.OpenHandCursor
                property real startX: 0
                property real startY: 0
                onPressed: mouse => {
                    startX = mouse.x - root.panX;
                    startY = mouse.y - root.panY;
                }
                onPositionChanged: mouse => {
                    if (pressed) {
                        root.panX = mouse.x - startX;
                        root.panY = mouse.y - startY;
                    }
                }
                onReleased: root.saveCamera()
            }
            Column {
                x: 43
                y: 30
                spacing: 10
                Text {
                    font.family: root.workspaceFont
                    text: "ПРОСТРАНСТВО / " + (root.current && root.current.sublesson ? "СУБ-УРОК" :
                                                                                        "УРОК")
                    color: "#686868"
                    font.pixelSize: 8
                    font.letterSpacing: 1.4
                }
                Text {
                    font.family: root.workspaceFont
                    text: ((root.workspaceState.courses.find(c => root.current && c.id
                                                                  === root.current.course)
                            || {}).demo ? "Демо" : "Локальный курс") + " · " + (
                              root.aiData.connected ? (root.aiData.verified ? "модель проверена" :
                                                                              "AI подключён") :
                                                      "AI не подключён")
                    color: "#474747"
                    font.pixelSize: 9
                }
            }
            Rectangle {
                visible: !root.aiData.busy
                anchors.bottom: parent.bottom
                anchors.bottomMargin: 23
                anchors.horizontalCenter: parent.horizontalCenter
                width: tools.implicitWidth + 24
                height: 44
                radius: 6
                color: "#080808"
                RowLayout {
                    id: tools
                    anchors.centerIn: parent
                    spacing: 5
                    ActionButton {
                        text: "−"
                        quiet: true
                        onClicked: root.zoomAt(viewport.width / 2, viewport.height / 2, root.zoom
                                               / 1.15)
                    }
                    ActionButton {
                        text: Math.round(root.zoom * 100) + "%"
                        quiet: true
                        onClicked: root.zoomAt(viewport.width / 2, viewport.height / 2, 1)
                    }
                    ActionButton {
                        text: "+"
                        quiet: true
                        onClicked: root.zoomAt(viewport.width / 2, viewport.height / 2, root.zoom
                                               * 1.15)
                    }
                    Item {
                        width: 15
                        height: 1
                    }
                    ActionButton {
                        text: "Показать всё"
                        quiet: true
                        onClicked: root.fitAll()
                    }
                }
            }
            Text {
                font.family: root.workspaceFont
                anchors.left: parent.left
                anchors.leftMargin: 43
                anchors.bottom: parent.bottom
                anchors.bottomMargin: 35
                text: "колесо · зум   /   пробел · движение"
                color: "#515151"
                font.pixelSize: 8
            }
            Text {
                font.family: root.workspaceFont
                anchors.right: parent.right
                anchors.rightMargin: 35
                anchors.bottom: parent.bottom
                anchors.bottomMargin: 35
                text: (root.current ? root.current.nodes.length : 0) + " блока"
                color: "#515151"
                font.pixelSize: 8
            }
        }
        Column {
            visible: root.section === "space" && root.current && root.current.nodes.length === 0
            x: 130
            y: 190
            width: parent.width - 260
            spacing: 24
            Text {
                font.family: root.workspaceFont
                width: parent.width
                text: root.current ? root.current.title : ""
                color: "#dddddd"
                font.pixelSize: 27
                wrapMode: Text.WordWrap
            }
            Text {
                font.family: root.workspaceFont
                width: parent.width
                text: root.current ? root.current.goal || "" : ""
                color: "#8b8b8b"
                font.pixelSize: 14
                wrapMode: Text.WordWrap
                lineHeight: 1.5
            }
            ActionButton {
                text: "Начать урок ↗"
                primary: true
                enabled: !root.aiData.busy
                onClicked: root.aiController.startLesson()
            }
        }
        LearningPages {
            board: root
            visible: root.section !== "space" && root.section !== "knowledge"
            anchors.top: tabsBar.bottom
            anchors.bottom: parent.bottom
            width: parent.width
        }
        KnowledgePage {
            board: root
            visible: root.section === "knowledge"
            anchors.top: tabsBar.bottom
            anchors.bottom: parent.bottom
            width: parent.width
        }
        Rectangle {
            visible: root.aiData.busy
            anchors.bottom: parent.bottom
            anchors.bottomMargin: 18
            anchors.horizontalCenter: parent.horizontalCenter
            width: Math.min(parent.width - 80, busyRow.implicitWidth + 32)
            height: 48
            radius: 5
            color: "#111111"
            RowLayout {
                id: busyRow
                anchors.centerIn: parent
                spacing: 20
                Text {
                    font.family: root.workspaceFont
                    text: root.aiData.operation
                    color: "#aaaaaa"
                    font.pixelSize: 11
                }
                ActionButton {
                    text: "Остановить"
                    onClicked: root.aiController.cancel()
                }
            }
        }
    }
    Rectangle {
        visible: root.toastText.length > 0
        anchors.bottom: parent.bottom
        anchors.bottomMargin: 90
        anchors.horizontalCenter: mainArea.horizontalCenter
        width: Math.min(mainArea.width - 80, 650)
        height: toast.implicitHeight + 36
        radius: 6
        color: "#151515"
        Text {
            id: toast
            font.family: root.workspaceFont
            x: 18
            y: 18
            width: parent.width - 36
            text: root.toastText
            color: "#cccccc"
            font.pixelSize: 12
            wrapMode: Text.WordWrap
        }
    }
    Repeater {
        model: [
            {
                edge: Qt.LeftEdge,
                x: 0,
                y: 8,
                w: 5,
                h: root.height - 16,
                cursor: Qt.SizeHorCursor
            },
            {
                edge: Qt.RightEdge,
                x: root.width - 5,
                y: 8,
                w: 5,
                h: root.height - 16,
                cursor: Qt.SizeHorCursor
            },
            {
                edge: Qt.TopEdge,
                x: 8,
                y: 0,
                w: root.width - 16,
                h: 5,
                cursor: Qt.SizeVerCursor
            },
            {
                edge: Qt.BottomEdge,
                x: 8,
                y: root.height - 5,
                w: root.width - 16,
                h: 5,
                cursor: Qt.SizeVerCursor
            },
            {
                edge: Qt.TopEdge | Qt.LeftEdge,
                x: 0,
                y: 0,
                w: 8,
                h: 8,
                cursor: Qt.SizeFDiagCursor
            },
            {
                edge: Qt.TopEdge | Qt.RightEdge,
                x: root.width - 8,
                y: 0,
                w: 8,
                h: 8,
                cursor: Qt.SizeBDiagCursor
            },
            {
                edge: Qt.BottomEdge | Qt.LeftEdge,
                x: 0,
                y: root.height - 8,
                w: 8,
                h: 8,
                cursor: Qt.SizeBDiagCursor
            },
            {
                edge: Qt.BottomEdge | Qt.RightEdge,
                x: root.width - 8,
                y: root.height - 8,
                w: 8,
                h: 8,
                cursor: Qt.SizeFDiagCursor
            }
        ]
        delegate: MouseArea {
            id: resizeHandle
            required property var modelData
            x: modelData.x
            y: modelData.y
            width: modelData.w
            height: modelData.h
            z: 10000
            enabled: root.visibility !== Window.Maximized
            cursorShape: modelData.cursor
            onPressed: root.startSystemResize(modelData.edge)
        }
    }
}
