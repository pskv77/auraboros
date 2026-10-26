import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

Rectangle {
    id: card
    objectName: "node-" + node.id
    required property var node
    required property var board
    property bool editing: false
    property bool selected: board.selectedNode === node.id
    property bool hasChildren: board.current ? board.current.nodes.some(n=>n.parent===node.id && n.kind!=="draft") : false
    property bool active: hover.hovered || selected || editing || node.kind === "draft"
    x: node.x; y: node.y
    width: 420
    height: contents.implicitHeight + 56
    radius: 8
    color: node.kind === "draft" || editing ? "#0c0c0c" : active ? "#080808" : "transparent"
    onXChanged: board.redraw()
    onYChanged: board.redraw()
    onHeightChanged: board.redraw()
    HoverHandler { id: hover }

    ColumnLayout {
        id: contents
        x: 28; y: 28; width: parent.width - 56
        spacing: 20
        Item {
            Layout.fillWidth: true
            implicitHeight: 22
            Row {
                spacing: 12
                anchors.verticalCenter: parent.verticalCenter
                Text { text: node.kind === "quiz" ? "?" : node.kind === "user" || node.kind === "draft" ? "↗" : "✦"; color: "#7d7d7d"; font.pixelSize: 13 }
                Text { text: node.kind === "quiz" ? "ПРОВЕРКА ПОНИМАНИЯ" : node.kind === "draft" ? "НОВЫЙ ВОПРОС" : node.kind === "user" ? "ТВОЙ ВОПРОС" : node.kind === "context" ? "ОТПРАВНАЯ ТОЧКА" : "AURABOROS"; color: "#6e6e6e"; font.pixelSize: 9; font.letterSpacing: 1.7 }
            }
            Text { anchors.right: parent.right; anchors.verticalCenter: parent.verticalCenter; text: "⠿"; color: "#656565"; font.pixelSize: 17; opacity: card.active ? 1 : 0.15 }
            MouseArea {
                anchors.fill: parent
                cursorShape: pressed ? Qt.ClosedHandCursor : Qt.OpenHandCursor
                drag.target: card
                drag.threshold: 3
                onPressed: { board.selectedNode = node.id; card.z = ++board.topZ }
                onReleased: { workspace.move(node.id,card.x,card.y); board.redraw() }
            }
        }
        Text { Layout.fillWidth: true; textFormat: Text.PlainText; text: node.kind==="complete" ? "Урок завершён" : node.title; color: "#e2e2e2"; font.pixelSize: 21; font.weight: Font.Medium; wrapMode: Text.WordWrap; lineHeight: 1.2 }
        Text {
            Layout.fillWidth: true
            visible: node.kind !== "draft" && !card.editing
            text: node.status==="streaming" && board.aiStream.node===node.id ? (board.aiStream.text || "Думаю…") : node.text
            color: "#a6a6a6"
            font.pixelSize: 15
            lineHeight: 1.6
            wrapMode: Text.WordWrap
            textFormat: Text.PlainText
        }
        TextArea {
            id: input
            Layout.fillWidth: true
            Layout.minimumHeight: 130
            visible: node.kind === "draft" || card.editing
            padding: 0
            placeholderText: "Куда ведёт твоя мысль?"
            placeholderTextColor: "#575757"
            text: card.editing || node.kind==="draft" ? node.text : ""
            onTextChanged: if(node.kind==="draft" && !card.editing) workspace.updateDraft(node.id,text)
            color: "#dddddd"
            font.pixelSize: 15
            wrapMode: TextEdit.Wrap
            selectByMouse: true
            background: Item {}
        }
        Text { Layout.fillWidth: true; visible: node.status==="error" || node.status==="interrupted"; textFormat: Text.PlainText; text: node.error || "Ответ прерван. Можно повторить."; color: "#a0a0a0"; font.pixelSize: 12; wrapMode: Text.WordWrap }
        RowLayout {
            Layout.fillWidth: true
            visible: node.kind!=="draft" && !card.editing
            ActionButton { visible: (node.kind==="ai" || node.kind==="user" || (node.kind==="quiz" && node.answer!==-1)) && !card.hasChildren && node.status!=="streaming" && node.status!=="error" && node.status!=="interrupted"; text: node.kind==="user" ? "Получить ответ ↗" : "Продолжить ↗"; enabled: !board.aiData.busy; onClicked: board.aiController.continueLesson(node.id) }
            ActionButton { visible: node.kind==="context" && !card.hasChildren; text: "Начать объяснение ↗"; enabled: !board.aiData.busy; onClicked: board.aiController.startLesson() }
            ActionButton { visible: node.status==="error" || node.status==="interrupted"; text: "Повторить ↗"; enabled: !board.aiData.busy; onClicked: board.aiController.retry(node.id) }
            ActionButton { visible: node.kind==="complete"; text: "Следующий урок ↗"; enabled: !board.aiData.busy; onClicked: board.aiController.nextLesson() }
            ActionButton { visible: node.kind==="complete"; text: "К курсу"; onClicked: board.section="courses" }
        }
        ColumnLayout {
            visible: node.kind === "quiz"
            Layout.fillWidth: true
            spacing: 3
            Repeater {
                model: node.options || []
                delegate: Rectangle {
                    required property string modelData
                    required property int index
                    Layout.fillWidth: true
                    implicitHeight: optionText.implicitHeight + 28
                    radius: 5
                    color: node.answer === index ? "#161616" : optionMouse.containsMouse ? "#101010" : "transparent"
                    Rectangle {
                        x: 0; y: 15; width: 16; height: 16; radius: 8
                        color: node.answer === index ? "#dedede" : "transparent"
                        border.width: 1; border.color: node.answer === index ? "#dedede" : "#454545"
                        Text { anchors.centerIn: parent; text: node.answer === index ? "•" : ""; color: "#111111"; font.pixelSize: 13 }
                    }
                    Text { id: optionText; x: 31; y: 13; width: parent.width - 40; text: modelData; color: node.answer === index ? "#eeeeee" : "#a4a4a4"; font.pixelSize: 13; wrapMode: Text.WordWrap; lineHeight: 1.3 }
                    MouseArea { id: optionMouse; anchors.fill: parent; hoverEnabled: true; cursorShape: Qt.PointingHandCursor; enabled: node.answer === -1; onClicked: workspace.answer(node.id,index) }
                }
            }
            ActionButton { visible: node.answer === -1; text: "Пока не знаю"; quiet: true; leftPadding: 0; onClicked: workspace.answer(node.id,-2) }
            Text {
                Layout.fillWidth: true
                visible: node.answer !== undefined && node.answer !== -1
                text: (node.answer === node.correct ? "✓ Верно. " : (node.answer === -2 ? "Разберёмся вместе. " : "× Есть над чем подумать. ")+"Правильный ответ: "+(node.options || [])[node.correct]+". ") + (node.explanation || "")
                textFormat: Text.PlainText
                wrapMode: Text.WordWrap; color: "#cccccc"; font.pixelSize: 13; lineHeight: 1.5
            }
        }
        RowLayout {
            Layout.fillWidth: true
            visible: node.kind !== "draft" && !card.editing
            opacity: card.active ? 1 : 0.24
            spacing: 12
            ActionButton { text: "+ вопрос"; quiet: true; leftPadding: 0; onClicked: workspace.draft(node.id) }
            ActionButton { text: "суб-урок ↗"; quiet: true; enabled: node.status!=="streaming"; onClicked: workspace.sublesson(node.id) }
            Item { Layout.fillWidth: true }
            ActionButton { visible: node.kind === "user"; text: "✎"; quiet: true; implicitWidth: 26; enabled: !board.aiData.busy; onClicked: { card.editing=true; input.text=node.text; input.forceActiveFocus() } }
        }
        ColumnLayout {
            Layout.fillWidth: true
            visible: node.kind === "draft" || card.editing
            Text { visible: card.editing; Layout.fillWidth: true; text: "Продолжение этой ветки будет удалено. Суб-уроки сохранятся."; color: "#969696"; font.pixelSize: 11; wrapMode: Text.WordWrap }
            RowLayout {
                ActionButton { text: card.editing ? "Сохранить" : "Отправить ↗"; primary: true; enabled: input.text.trim().length>0 && !board.aiData.busy; onClicked: { if(card.editing) { workspace.edit(node.id,input.text); card.editing=false } else workspace.submit(node.id,input.text) } }
                ActionButton { text: "Отмена"; quiet: true; onClicked: { if(card.editing) card.editing=false; else workspace.discard(node.id) } }
            }
        }
    }
}
