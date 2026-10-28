pragma ComponentBehavior: Bound
import QtQuick
import QtQuick.Layouts

ColumnLayout {
    id: panel
    required property var board
    readonly property var workspaceController: panel.board.workspaceController
    readonly property string workspaceFont: panel.board.workspaceFont
    property var records: []
    property bool stale: false
    property bool history: false
    spacing: 8
    function verdictText(verdict) {
        return {
            confirmed: "Подтверждено",
            refuted: "Опровергнуто",
            disputed: "Спорно",
            insufficient: "Недостаточно данных"
        }[verdict] || "Не проверено";
    }
    function statusText(status) {
        return {
            complete: "Проверка завершена",
            partial: "Частичная проверка",
            error: "Ошибка проверки",
            unchecked: "Не проверено"
        }[status] || "Не проверено";
    }
    Text {
        font.family: panel.workspaceFont
        Layout.fillWidth: true
        text: "Источники и проверка"
        color: "#aaaaaa"
        font.pixelSize: 12
    }
    Text {
        font.family: panel.workspaceFont
        Layout.fillWidth: true
        visible: !panel.records.length || panel.stale
        text: panel.stale ? "Материал изменён после проверки." : "Не проверено"
        color: "#888888"
        font.pixelSize: 11
        wrapMode: Text.WordWrap
    }
    Repeater {
        model: panel.history ? panel.records : panel.records.slice(-1)
        delegate: ColumnLayout {
            id: recordView
            required property var modelData
            property var result: modelData.result
            property bool expanded: false
            Layout.fillWidth: true
            spacing: 8
            Text {
                font.family: panel.workspaceFont
                Layout.fillWidth: true
                text: panel.statusText(recordView.result.status) + " · "
                      + recordView.result.checkedAt.slice(0, 10)
                color: "#999999"
                font.pixelSize: 11
                wrapMode: Text.WordWrap
            }
            Text {
                font.family: panel.workspaceFont
                Layout.fillWidth: true
                visible: !!recordView.result.limitation
                text: recordView.result.limitation || ""
                textFormat: Text.PlainText
                color: "#c1a078"
                font.pixelSize: 11
                wrapMode: Text.WordWrap
            }
            Repeater {
                model: recordView.result.sources || []
                delegate: ActionButton {
                    required property var modelData
                    Layout.fillWidth: true
                    text: modelData.id + " · " + modelData.title + " ↗"
                    quiet: true
                    leftPadding: 0
                    onClicked: panel.workspaceController.openSource(modelData.url)
                }
            }
            ActionButton {
                visible: recordView.result.claims.length > 0
                text: (recordView.expanded ? "▾ " : "▸ ") + "Утверждения ("
                      + recordView.result.claims.length + ")"
                quiet: true
                leftPadding: 0
                onClicked: recordView.expanded = !recordView.expanded
            }
            Repeater {
                model: recordView.expanded ? recordView.result.claims : []
                delegate: ColumnLayout {
                    id: claimView
                    required property var modelData
                    Layout.fillWidth: true
                    spacing: 5
                    Text {
                        font.family: panel.workspaceFont
                        Layout.fillWidth: true
                        text: panel.verdictText(claimView.modelData.verdict) + " · "
                              + claimView.modelData.text
                        textFormat: Text.PlainText
                        color: claimView.modelData.verdict === "confirmed" ? "#a6b8a5" : "#c1a078"
                        font.pixelSize: 12
                        wrapMode: Text.WordWrap
                    }
                    Text {
                        font.family: panel.workspaceFont
                        Layout.fillWidth: true
                        text: claimView.modelData.explanation
                        textFormat: Text.PlainText
                        color: "#999999"
                        font.pixelSize: 11
                        wrapMode: Text.WordWrap
                    }
                    Repeater {
                        model: claimView.modelData.citations
                        delegate: Text {
                            font.family: panel.workspaceFont
                            required property var modelData
                            Layout.fillWidth: true
                            text: modelData.source + ": «" + modelData.quote + "»"
                            textFormat: Text.PlainText
                            color: "#888888"
                            font.pixelSize: 11
                            wrapMode: Text.WordWrap
                        }
                    }
                }
            }
        }
    }
    ActionButton {
        visible: panel.records.length > 1
        text: (panel.history ? "Скрыть историю" : "История проверок") + " (" + panel.records.length
              + ")"
        quiet: true
        leftPadding: 0
        onClicked: panel.history = !panel.history
    }
}
