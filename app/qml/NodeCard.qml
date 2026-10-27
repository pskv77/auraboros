pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

Rectangle {
    id: card
    objectName: "node-" + card.node.id
    required property var node
    required property var board
    property bool editing: false
    property bool selected: board.selectedNode === card.node.id
    property bool hasChildren: board.current ? board.current.nodes.some(n => n.parent
                                                                             === card.node.id
                                                                             && n.kind !== "draft") :
                                               false
    property bool active: hover.hovered || selected || editing || card.node.kind === "draft"
    x: card.node.x
    y: card.node.y
    width: 420
    height: contents.implicitHeight + 56
    radius: 8
    color: card.node.kind === "draft" || editing ? "#0c0c0c" : active ? "#080808" : "transparent"
    onXChanged: board.redraw()
    onYChanged: board.redraw()
    onHeightChanged: board.redraw()
    HoverHandler {
        id: hover
    }

    ColumnLayout {
        id: contents
        x: 28
        y: 28
        width: parent.width - 56
        spacing: 20
        Item {
            Layout.fillWidth: true
            implicitHeight: 22
            Row {
                spacing: 12
                anchors.verticalCenter: parent.verticalCenter
                Text {
                    font.family: workspace.font
                    text: card.node.kind === "quiz" ? "?" 
                        : card.node.kind === "diagram" ? "⊞"
                        : card.node.kind === "image" ? "▨"
                        : card.node.kind === "questionnaire" ? "☑"
                        : card.node.kind === "user" || card.node.kind === "draft" ? "↗" 
                        : "✦"
                    color: "#7d7d7d"
                    font.pixelSize: 13
                }
                Text {
                    font.family: workspace.font
                    text: card.node.kind === "quiz" ? "ПРОВЕРКА ПОНИМАНИЯ" 
                        : card.node.kind === "diagram" ? "БЛОК-СХЕМА"
                        : card.node.kind === "image" ? "ИЗОБРАЖЕНИЕ"
                        : card.node.kind === "questionnaire" ? "ОПРОСНИК"
                        : card.node.kind === "draft" ? "НОВЫЙ ВОПРОС" 
                        : card.node.kind === "user" ? "ТВОЙ ВОПРОС" 
                        : card.node.kind === "context" ? "ОТПРАВНАЯ ТОЧКА" 
                        : "AURABOROS"
                    color: "#6e6e6e"
                    font.pixelSize: 9
                    font.letterSpacing: 1.7
                }
            }
            Text {
                font.family: workspace.font
                anchors.right: parent.right
                anchors.verticalCenter: parent.verticalCenter
                text: "⠿"
                color: "#656565"
                font.pixelSize: 17
                opacity: card.active ? 1 : 0.15
            }
            MouseArea {
                anchors.fill: parent
                cursorShape: pressed ? Qt.ClosedHandCursor : Qt.OpenHandCursor
                drag.target: card
                drag.threshold: 3
                onPressed: {
                    card.board.selectedNode = card.node.id;
                    card.z = ++card.board.topZ;
                }
                onReleased: {
                    workspace.move(card.node.id, card.x, card.y);
                    card.board.redraw();
                }
            }
        }
        Text {
            font.family: workspace.font
            Layout.fillWidth: true
            textFormat: Text.PlainText
            text: card.node.kind === "complete" ? "Урок завершён" : card.node.title
            color: "#e2e2e2"
            font.pixelSize: 21
            font.weight: Font.Medium
            wrapMode: Text.WordWrap
            lineHeight: 1.2
        }
        Text {
            font.family: workspace.font
            Layout.fillWidth: true
            visible: card.node.kind !== "draft" && !card.editing && card.node.text !== ""
            text: card.node.status === "streaming" && ai.stream.node === card.node.id ? (
                                                                                            ai.stream.text
                                                                                            || "Думаю…") :
                                                                                        card.node.text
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
            visible: card.node.kind === "draft" || card.editing
            padding: 0
            placeholderText: "Куда ведёт твоя мысль?"
            placeholderTextColor: "#575757"
            text: card.editing || card.node.kind === "draft" ? card.node.text : ""
            onTextChanged: if (card.node.kind === "draft" && !card.editing)
                               workspace.updateDraft(card.node.id, text)
            color: "#dddddd"
            font.pixelSize: 15
            wrapMode: TextEdit.Wrap
            selectByMouse: true
            background: Item {}
        }
        Text {
            font.family: workspace.font
            Layout.fillWidth: true
            visible: card.node.status === "error" || card.node.status === "interrupted"
            textFormat: Text.PlainText
            text: card.node.error || "Ответ прерван. Можно повторить."
            color: "#a0a0a0"
            font.pixelSize: 12
            wrapMode: Text.WordWrap
        }
        RowLayout {
            Layout.fillWidth: true
            visible: card.node.kind !== "draft" && !card.editing
            ActionButton {
                visible: (card.node.kind === "ai" || card.node.kind === "user" || (card.node.kind === "quiz"
                                                                                   && card.node.answer
                                                                                   !== -1)) &&
                         !card.hasChildren && card.node.status !== "streaming" && card.node.status
                         !== "error" && card.node.status !== "interrupted"
                text: card.node.kind === "user" ? "Получить ответ ↗" : "Продолжить ↗"
                enabled: !ai.data.busy
                onClicked: ai.continueLesson(card.node.id)
            }
            ActionButton {
                visible: card.node.kind === "context" && !card.hasChildren
                text: "Начать объяснение ↗"
                enabled: !ai.data.busy
                onClicked: ai.startLesson()
            }
            ActionButton {
                visible: card.node.status === "error" || card.node.status === "interrupted"
                text: "Повторить ↗"
                enabled: !ai.data.busy
                onClicked: ai.retry(card.node.id)
            }
            ActionButton {
                visible: card.node.kind === "complete"
                text: "Следующий урок ↗"
                enabled: !ai.data.busy
                onClicked: ai.nextLesson()
            }
            ActionButton {
                visible: card.node.kind === "complete"
                text: "К курсу"
                onClicked: card.board.section = "courses"
            }
        }
        
        ColumnLayout {
            visible: card.node.kind === "quiz"
            Layout.fillWidth: true
            spacing: 3
            Text {
                font.family: workspace.font
                Layout.fillWidth: true
                visible: card.node.graded === false
                text: "Достоверность задания оспорена. Ответ сохраняется без оценки освоения."
                textFormat: Text.PlainText
                color: "#c1a078"
                font.pixelSize: 12
                wrapMode: Text.WordWrap
            }
            Repeater {
                model: card.node.options || []
                delegate: Rectangle {
                    id: quizOption
                    required property string modelData
                    required property int index
                    Layout.fillWidth: true
                    implicitHeight: optionText.implicitHeight + 28
                    radius: 5
                    color: card.node.answer === index ? "#161616" : optionMouse.containsMouse
                                                        ? "#101010" : "transparent"
                    Rectangle {
                        x: 0
                        y: 15
                        width: 16
                        height: 16
                        radius: 8
                        color: card.node.answer === quizOption.index ? "#dedede" : "transparent"
                        border.width: 1
                        border.color: card.node.answer === quizOption.index ? "#dedede" : "#454545"
                        Text {
                            font.family: workspace.font
                            anchors.centerIn: parent
                            text: card.node.answer === quizOption.index ? "•" : ""
                            color: "#111111"
                            font.pixelSize: 13
                        }
                    }
                    Text {
                        id: optionText
                        font.family: workspace.font
                        x: 31
                        y: 13
                        width: parent.width - 40
                        text: quizOption.modelData
                        textFormat: Text.PlainText
                        color: card.node.answer === quizOption.index ? "#eeeeee" : "#a4a4a4"
                        font.pixelSize: 13
                        wrapMode: Text.WordWrap
                        lineHeight: 1.3
                    }
                    MouseArea {
                        id: optionMouse
                        anchors.fill: parent
                        hoverEnabled: true
                        cursorShape: Qt.PointingHandCursor
                        enabled: card.node.answer === -1
                        onClicked: workspace.answer(card.node.id, quizOption.index)
                    }
                }
            }
            ActionButton {
                visible: card.node.answer === -1
                text: "Пока не знаю"
                quiet: true
                leftPadding: 0
                onClicked: workspace.answer(card.node.id, -2)
            }
            Text {
                font.family: workspace.font
                Layout.fillWidth: true
                visible: card.node.answer !== undefined && card.node.answer !== -1
                text: card.node.graded === false ? "Ответ сохранён без оценки. " + (
                                                       card.node.explanation || "") : (
                                                       card.node.answer === card.node.correct
                                                       ? "✓ Верно. " : (card.node.answer === -2
                                                                        ? "Разберёмся вместе. " :
                                                                          "× Есть над чем подумать. ")
                                                         + "Правильный ответ: " + (
                                                             card.node.options
                                                             || [])[card.node.correct] + ". ") + (
                                                       card.node.explanation || "")
                textFormat: Text.PlainText
                wrapMode: Text.WordWrap
                color: "#cccccc"
                font.pixelSize: 13
                lineHeight: 1.5
            }
        }

        ColumnLayout {
            visible: card.node.kind === "diagram"
            Layout.fillWidth: true
            spacing: 8
            
            Rectangle {
                Layout.fillWidth: true
                Layout.preferredHeight: 250
                color: "#111111"
                radius: 6
                clip: true
                
                Image {
                    anchors.fill: parent
                    anchors.margins: 10
                    source: card.node.imageUrl || ""
                    fillMode: Image.PreserveAspectFit
                    visible: card.node.imageUrl !== ""
                    
                    BusyIndicator {
                        anchors.centerIn: parent
                        running: parent.status === Image.Loading
                        visible: running
                    }
                }
                
                Text {
                    visible: card.node.imageUrl === ""
                    anchors.centerIn: parent
                    text: "Код схемы:\n" + (card.node.diagramCode || "")
                    color: "#888888"
                    font.pixelSize: 12
                    wrapMode: Text.WordWrap
                }
            }
            Text {
                font.family: workspace.font
                Layout.fillWidth: true
                visible: card.node.text !== ""
                text: card.node.text
                color: "#a6a6a6"
                font.pixelSize: 12
                wrapMode: Text.WordWrap
            }
        }

        ColumnLayout {
            visible: card.node.kind === "image"
            Layout.fillWidth: true
            spacing: 8
            
            Image {
                Layout.fillWidth: true
                Layout.preferredHeight: width * 0.6
                source: card.node.imageUrl || ""
                fillMode: Image.PreserveAspectFit
                visible: card.node.imageUrl !== ""
            }
            Text {
                visible: card.node.imageUrl === ""
                Layout.fillWidth: true
                text: "Ожидает генерации по промпту: " + (card.node.imagePrompt || "")
                color: "#888888"
                font.pixelSize: 12
                wrapMode: Text.WordWrap
            }
        }

        ColumnLayout {
            visible: card.node.kind === "questionnaire"
            Layout.fillWidth: true
            spacing: 12
            
            Repeater {
                model: card.node.questionnaire || []
                delegate: ColumnLayout {
                    required property var modelData
                    required property int index
                    Layout.fillWidth: true
                    spacing: 6
                    
                    Text {
                        font.family: workspace.font
                        Layout.fillWidth: true
                        text: (index + 1) + ". " + modelData.text
                        color: "#dddddd"
                        font.pixelSize: 14
                        wrapMode: Text.WordWrap
                    }
                    
                    Repeater {
                        model: modelData.type === "choice" ? modelData.options : []
                        delegate: ActionButton {
                            text: modelData
                            quiet: true
                            onClicked: console.log("Ответ на вопрос", index, ":", modelData)
                        }
                    }
                }
            }
        }

        RowLayout {
            Layout.fillWidth: true
            visible: card.node.kind !== "draft" && !card.editing
            opacity: card.active ? 1 : 0.24
            spacing: 12
            ActionButton {
                text: "+ вопрос"
                quiet: true
                leftPadding: 0
                onClicked: workspace.draft(card.node.id)
            }
            ActionButton {
                text: "суб-урок ↗"
                quiet: true
                enabled: card.node.status !== "streaming"
                onClicked: workspace.sublesson(card.node.id)
            }
            Item {
                Layout.fillWidth: true
            }
            ActionButton {
                visible: card.node.kind === "user"
                text: "✎"
                quiet: true
                implicitWidth: 26
                enabled: !ai.data.busy
                onClicked: {
                    card.editing = true;
                    input.text = card.node.text;
                    input.forceActiveFocus();
                }
            }
        }
        FactCheckPanel {
            objectName: "factcheck-" + card.node.id
            Layout.fillWidth: true
            visible: (card.node.kind === "ai" || card.node.kind === "complete" || (card.node.kind === "quiz"
                                                                                   && card.node.answer
                                                                                   !== -1))
                     && card.node.status !== "streaming"
            records: visible ? card.node.factChecks || [] : []
        }
        ActionButton {
            objectName: "check-" + card.node.id
            visible: (card.node.kind === "ai" || card.node.kind === "complete" || (card.node.kind === "quiz"
                                                                                   && card.node.answer
                                                                                   !== -1))
                     && card.node.status !== "streaming"
            text: "Проверить"
            quiet: true
            enabled: !ai.data.busy && !!card.node.text
            onClicked: ai.factCheck(card.node.id)
        }
        ColumnLayout {
            Layout.fillWidth: true
            visible: card.node.kind === "draft" || card.editing
            Text {
                font.family: workspace.font
                visible: card.editing
                Layout.fillWidth: true
                text: "Продолжение этой ветки будет удалено. Суб-уроки сохранятся."
                color: "#969696"
                font.pixelSize: 11
                wrapMode: Text.WordWrap
            }
            RowLayout {
                ActionButton {
                    text: card.editing ? "Сохранить" : "Отправить ↗"
                    primary: true
                    enabled: input.text.trim().length > 0 && !ai.data.busy
                    onClicked: {
                        if (card.editing) {
                            workspace.edit(card.node.id, input.text);
                            card.editing = false;
                        } else
                            workspace.submit(card.node.id, input.text);
                    }
                }
                ActionButton {
                    text: "Отмена"
                    quiet: true
                    onClicked: {
                        if (card.editing)
                            card.editing = false;
                        else
                            workspace.discard(card.node.id);
                    }
                }
            }
        }
    }
}