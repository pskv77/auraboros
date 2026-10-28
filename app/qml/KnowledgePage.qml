pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

Item {
    id: page
    objectName: "knowledge-page"
    required property var board
    readonly property var workspaceController: page.board.workspaceController
    readonly property string workspaceFont: page.board.workspaceFont
    property var graph: page.board.workspaceKnowledge
    property string selectedId: ""
    property var selected: graph.concepts.find(c => c.id === selectedId) || null
    property var statusKeys: ["", "unverified", "learning", "demonstrated", "gap"]
    property var visibleConcepts: graph.concepts.filter(c => {
        let query = search.text.trim().toLowerCase();
        let label = [c.label, c.domain].concat(c.aliases).join(" ").toLowerCase();
        let course = courses.currentIndex > 0 ? board.workspaceState.courses[courses.currentIndex
                                                                             - 1] : null;
        return (!query || label.includes(query)) && (!statusKeys[status.currentIndex] || c.status
                                                     === statusKeys[status.currentIndex]) && (
                    !course || c.courses.includes(course.id));
    })
    property real panX: graph.camera.x
    property real panY: graph.camera.y
    property real zoom: graph.camera.zoom
    function statusText(key) {
        return {
            unverified: "Не проверено",
            learning: "Изучается",
            demonstrated: "Подтверждено ответом",
            gap: "Есть пробелы"
        }[key] || "Не проверено";
    }
    function relationText(key) {
        return {
            prerequisite: "необходимо для →",
            part_of: "часть понятия →",
            related: "связано с"
        }[key] || "";
    }
    function saveCamera() {
        if (workspaceController)
            workspaceController.knowledgeCamera(panX, panY, zoom);
    }
    function zoomAt(px, py, next) {
        next = Math.max(0.25, Math.min(1.8, next));
        let wx = (px - panX) / zoom, wy = (py - panY) / zoom;
        panX = px - wx * next;
        panY = py - wy * next;
        zoom = next;
        saveCamera();
    }
    function fitAll() {
        if (!visibleConcepts.length)
            return;
        let minX = Math.min(...visibleConcepts.map(c => c.x)), minY = Math.min(
                                                                   ...visibleConcepts.map(c
                                                                                          => c.y));
        let maxX = Math.max(...visibleConcepts.map(c => c.x + 240)), maxY = Math.max(
                                                                         ...visibleConcepts.map(c
                                                                                                => c.y + 110));
        zoom = Math.max(0.25, Math.min(1.1, (canvasArea.width - 60) / (maxX - minX), (canvasArea.height
                                                                                      - 60) / (maxY
                                                                                               - minY)));
        panX = (canvasArea.width - (maxX - minX) * zoom) / 2 - minX * zoom;
        panY = (canvasArea.height - (maxY - minY) * zoom) / 2 - minY * zoom;
        saveCamera();
    }
    onPanXChanged: edges.requestPaint()
    onPanYChanged: edges.requestPaint()
    onZoomChanged: edges.requestPaint()
    onVisibleConceptsChanged: edges.requestPaint()
    onGraphChanged: edges.requestPaint()

    ColumnLayout {
        id: header
        x: 30
        y: 28
        width: parent.width - 60
        spacing: 12
        Text {
            font.family: page.workspaceFont
            text: "Граф знаний"
            color: "#dedede"
            font.pixelSize: 28
        }
        Text {
            font.family: page.workspaceFont
            Layout.fillWidth: true
            text: page.graph.error || (page.graph.pending ? "Ожидают анализа: " + page.graph.pending
                                                            + ". Обновятся при следующем AI-запросе в соответствующей ветке." :
                                                            "Понятия и связи из твоих учебных шагов. Оценка основана на ответах и может меняться.")
            textFormat: Text.PlainText
            wrapMode: Text.WordWrap
            color: page.graph.error ? "#dddddd" : "#858585"
            font.pixelSize: 11
        }
        
        RowLayout {
            Layout.fillWidth: true
            TextField {
                id: search
                objectName: "knowledge-search"
                Layout.fillWidth: true
                implicitHeight: 44
                placeholderText: "Найти понятие (Enter — умный поиск API)"
                color: "#dddddd"
                placeholderTextColor: "#666666"
                background: Rectangle {
                    color: "#101010"
                    radius: 5
                }
                
                property string apiResult: ""
                onAccepted: {
                    let res = workspace.searchGraph(text)
                    if (res.error) {
                        apiResult = "API: " + res.error
                    } else {
                        apiResult = "Умный поиск (API) нашёл концептов: " + res.concepts.length
                    }
                }
            }
            MonoCombo {
                id: status
                objectName: "knowledge-status"
                Layout.preferredWidth: 195
                model: ["Все статусы", "Не проверено", "Изучается", "Подтверждено ответом",
                    "Есть пробелы"]
            }
            MonoCombo {
                id: courses
                objectName: "knowledge-course"
                Layout.preferredWidth: 195
                model: ["Все курсы"].concat(page.board.workspaceState.courses.map(c => c.title))
            }
        }
        
        Text {
            font.family: workspace.font
            Layout.fillWidth: true
            visible: search.apiResult !== ""
            text: search.apiResult
            color: "#c1a078"
            font.pixelSize: 11
            wrapMode: Text.WordWrap
        }
    }
    
    Rectangle {
        id: canvasArea
        objectName: "knowledge-canvas"
        anchors.top: header.bottom
        anchors.topMargin: 20
        anchors.left: parent.left
        anchors.leftMargin: 20
        anchors.bottom: parent.bottom
        anchors.bottomMargin: 20
        anchors.right: details.left
        anchors.rightMargin: 16
        color: "#080808"
        border.color: "#1b1b1b"
        radius: 6
        clip: true
        MouseArea {
            anchors.fill: parent
            acceptedButtons: Qt.LeftButton | Qt.MiddleButton
            cursorShape: pressed ? Qt.ClosedHandCursor : Qt.OpenHandCursor
            property real startX: 0
            property real startY: 0
            onPressed: mouse => {
                startX = mouse.x - page.panX;
                startY = mouse.y - page.panY;
            }
            onPositionChanged: mouse => {
                if (pressed) {
                    page.panX = mouse.x - startX;
                    page.panY = mouse.y - startY;
                }
            }
            onReleased: page.saveCamera()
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
                ctx.translate(page.panX, page.panY);
                ctx.scale(page.zoom, page.zoom);
                ctx.lineWidth = 1 / page.zoom;
                ctx.font = "10px sans-serif";
                ctx.textAlign = "center";
                for (let relation of page.graph.relations) {
                    let source = page.visibleConcepts.find(c => c.id === relation.source);
                    let target = page.visibleConcepts.find(c => c.id === relation.target);
                    if (!source || !target)
                        continue;
                    let sx = source.x + 120, sy = source.y + 55, tx = target.x + 120, ty = target.y
                                                                                      + 55;
                    let dx = tx - sx, dy = ty - sy;
                    let inset = Math.min(125 / Math.max(1, Math.abs(dx)), 60 / Math.max(1, Math.abs(
                                                                                            dy)));
                    let x1 = sx + dx * inset, y1 = sy + dy * inset, x2 = tx - dx * inset, y2 = ty
                                                                                          - dy * inset;
                    ctx.strokeStyle = "#555555";
                    ctx.beginPath();
                    ctx.moveTo(x1, y1);
                    ctx.lineTo(x2, y2);
                    ctx.stroke();
                    if (relation.kind !== "related") {
                        let angle = Math.atan2(dy, dx);
                        ctx.beginPath();
                        ctx.moveTo(x2 - 9 * Math.cos(angle - 0.45), y2 - 9 * Math.sin(angle
                                                                                      - 0.45));


                        ctx.lineTo(x2, y2);
                        ctx.lineTo(x2 - 9 * Math.cos(angle + 0.45), y2 - 9 * Math.sin(angle
                                                                                      + 0.45));


                        ctx.stroke();
                    }
                    ctx.fillStyle = "#aaaaaa";
                    ctx.fillText(page.relationText(relation.kind), (sx + tx) / 2, (sy + ty) / 2
                                 - 5);
                }
            }
        }
        Item {
            x: page.panX
            y: page.panY
            scale: page.zoom
            transformOrigin: Item.TopLeft
            Repeater {
                model: page.visibleConcepts
                delegate: Rectangle {
                    id: conceptCard
                    required property var modelData
                    objectName: "concept-" + modelData.id
                    x: modelData.x
                    y: modelData.y
                    width: 240
                    height: 110
                    color: "#101010"
                    border.color: page.selectedId === modelData.id ? "#dddddd" : "#454545"
                    radius: 6
                    Column {
                        x: 14
                        y: 12
                        width: parent.width - 28
                        spacing: 7
                        Text {
                            font.family: page.workspaceFont
                            width: parent.width
                            text: conceptCard.modelData.domain
                            textFormat: Text.PlainText
                            color: "#777777"
                            font.pixelSize: 9
                            elide: Text.ElideRight
                        }
                        Text {
                            font.family: page.workspaceFont
                            width: parent.width
                            text: conceptCard.modelData.label
                            textFormat: Text.PlainText
                            color: "#dddddd"
                            font.pixelSize: 13
                            elide: Text.ElideRight
                        }
                        Text {
                            font.family: page.workspaceFont
                            text: page.statusText(conceptCard.modelData.status)
                            color: conceptCard.modelData.status === "gap" ? "#ffffff" : "#a0a0a0"
                            font.pixelSize: 10
                        }
                    }
                    MouseArea {
                        anchors.fill: parent
                        cursorShape: Qt.PointingHandCursor
                        onClicked: page.selectedId = conceptCard.modelData.id
                    }
                }
            }
        }
        WheelHandler {
            target: null
            onWheel: event => page.zoomAt(event.x, event.y, page.zoom * Math.pow(1.0015,
                                                                                 event.angleDelta.y))
        }
        Text {
            font.family: page.workspaceFont
            objectName: "knowledge-empty"
            visible: page.visibleConcepts.length === 0
            anchors.centerIn: parent
            width: parent.width - 60
            text: page.graph.concepts.length ? "Нет понятий по выбранным условиям." :
                                               "Здесь появятся понятия и связи после учебных шагов с AI.\nПоказ материала ещё не означает, что он усвоен."
            horizontalAlignment: Text.AlignHCenter
            wrapMode: Text.WordWrap
            color: "#777777"
            font.pixelSize: 12
        }
        Row {
            anchors.bottom: parent.bottom
            anchors.bottomMargin: 12
            anchors.left: parent.left
            anchors.leftMargin: 12
            spacing: 5
            ActionButton {
                text: "−"
                onClicked: page.zoomAt(canvasArea.width / 2, canvasArea.height / 2, page.zoom
                                       / 1.15)

            }
            ActionButton {
                text: Math.round(page.zoom * 100) + "%"
                onClicked: page.zoomAt(canvasArea.width / 2, canvasArea.height / 2, 1)
            }
            ActionButton {
                text: "+"
                onClicked: page.zoomAt(canvasArea.width / 2, canvasArea.height / 2, page.zoom
                                       * 1.15)

            }
            ActionButton {
                text: "Показать всё"
                onClicked: page.fitAll()
            }
        }
    }
    ScrollView {
        id: details
        objectName: "knowledge-details"
        anchors.top: canvasArea.top
        anchors.bottom: canvasArea.bottom
        anchors.right: parent.right
        anchors.rightMargin: 25
        width: 290
        contentWidth: availableWidth
        clip: true
        ColumnLayout {
            width: details.availableWidth
            spacing: 15
            Text {
                font.family: page.workspaceFont
                Layout.fillWidth: true
                text: page.selected ? page.selected.label : "Выбери понятие"
                textFormat: Text.PlainText
                color: "#dddddd"
                font.pixelSize: 19
                wrapMode: Text.WordWrap
            }
            Text {
                font.family: page.workspaceFont
                Layout.fillWidth: true
                text: page.selected ? page.statusText(page.selected.status) :
                                      "Открой понятие, чтобы увидеть основания оценки и исходные учебные шаги."
                color: "#aaaaaa"
                font.pixelSize: 12
                wrapMode: Text.WordWrap
            }
            Text {
                font.family: page.workspaceFont
                Layout.fillWidth: true
                text: page.selected ? page.selected.reason : ""
                textFormat: Text.PlainText
                color: "#999999"
                font.pixelSize: 12
                wrapMode: Text.WordWrap
            }
            Text {
                font.family: page.workspaceFont
                Layout.fillWidth: true
                visible: !!page.selected
                text: "Достоверность материала: " + (page.selected ? ({
                                                                          confirmed:
                                                                          "подтверждена источниками",
                                                                          refuted: "опровергнута",
                                                                          disputed: "спорная",
                                                                          insufficient:
                                                                          "недостаточно данных"
                                                                      }[page.selected.reliability]
                                                                      || "не проверена") : "")
                color: "#c1a078"
                font.pixelSize: 11
                wrapMode: Text.WordWrap
            }
            Text {
                font.family: page.workspaceFont
                Layout.fillWidth: true
                visible: !!page.selected && !!page.selected.misconception
                text: page.selected ? "ПРОБЕЛ\n" + page.selected.misconception : ""
                textFormat: Text.PlainText
                color: "#cccccc"
                font.pixelSize: 12
                wrapMode: Text.WordWrap
            }
            Repeater {
                model: page.selected ? page.graph.relations.filter(r => r.source === page.selectedId
                                                                        || r.target
                                                                        === page.selectedId) : []
                delegate: ActionButton {
                    id: relationLink
                    required property var modelData
                    property string otherId: modelData.source === page.selectedId
                                             ? modelData.target : modelData.source
                    property var other: page.graph.concepts.find(c => c.id === otherId)
                    Layout.fillWidth: true
                    text: (modelData.source === page.selectedId || modelData.kind === "related"
                           ? page.relationText(modelData.kind) : modelData.kind === "prerequisite"
                             ? "← требуется" : "← включает") + " " + (other ? other.label : "")
                    onClicked: page.selectedId = otherId
                }
            }
            Text {
                font.family: page.workspaceFont
                visible: !!page.selected
                text: "ОСНОВАНИЯ"
                color: "#777777"
                font.pixelSize: 10
            }
            Repeater {
                model: page.selected ? page.selected.evidence : []
                delegate: ColumnLayout {
                    id: evidenceEntry
                    required property var modelData
                    Layout.fillWidth: true
                    Text {
                        font.family: page.workspaceFont
                        Layout.fillWidth: true
                        text: evidenceEntry.modelData.reason
                        textFormat: Text.PlainText
                        wrapMode: Text.WordWrap
                        color: "#999999"
                        font.pixelSize: 11
                    }
                    Text {
                        font.family: page.workspaceFont
                        Layout.fillWidth: true
                        text: evidenceEntry.modelData.source.payload.text
                              || evidenceEntry.modelData.source.payload.answer
                              || evidenceEntry.modelData.source.payload.goal || ""
                        textFormat: Text.PlainText
                        wrapMode: Text.WordWrap
                        maximumLineCount: 4
                        elide: Text.ElideRight
                        color: "#707070"
                        font.pixelSize: 10
                    }
                    ActionButton {
                        objectName: "evidence-" + evidenceEntry.modelData.event
                        visible: !!evidenceEntry.modelData.source.space || !
                                 !evidenceEntry.modelData.source.course
                        text: "Открыть учебный шаг ↗"
                        leftPadding: 0
                        onClicked: page.workspaceController.openKnowledgeEvidence(
                                       evidenceEntry.modelData.event)
                    }
                }
            }
        }
    }
}