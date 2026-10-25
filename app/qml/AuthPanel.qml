import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

ColumnLayout {
    visible: !!ai.data.auth.message || !!ai.data.auth.promptId
    spacing: 16
    Text {
        font.family: workspace.font
        Layout.fillWidth: true
        text: ai.data.auth.message || ""
        color: "#b0b0b0"
        font.pixelSize: 13
        wrapMode: Text.WordWrap
        lineHeight: 1.5
    }
    RowLayout {
        ActionButton {
            visible: !!ai.data.auth.url
            text: "Открыть страницу входа ↗"
            onClicked: ai.openAuth()
        }
        ActionButton {
            visible: ai.data.busy
            text: "Отменить вход"
            onClicked: ai.cancel()
        }
    }
    MonoCombo {
        id: authChoice
        visible: !!ai.data.auth.promptId && ai.data.auth.prompt && ai.data.auth.prompt.type
                 === "select"
        Layout.fillWidth: true
        model: ai.data.auth.prompt ? ai.data.auth.prompt.options || [] : []
        textRole: "label"
        valueRole: "id"
    }
    TextField {
        id: authCode
        Layout.fillWidth: true
        implicitHeight: 45
        visible: !!ai.data.auth.promptId && ai.data.auth.prompt && ai.data.auth.prompt.type
                 !== "select"
        placeholderText: ai.data.auth.prompt ? ai.data.auth.prompt.placeholder
                                               || "Код или URL из браузера" : ""
        echoMode: ai.data.auth.prompt && ai.data.auth.prompt.type === "secret" ? TextInput.Password :
                                                                                 TextInput.Normal
        color: "#dddddd"
        placeholderTextColor: "#666666"
        padding: 14
        background: Rectangle {
            color: "#101010"
            radius: 5
        }
        onAccepted: {
            ai.authReply(text);
            clear();
        }
    }
    ActionButton {
        visible: !!ai.data.auth.promptId
        text: "Продолжить"
        primary: true
        enabled: authChoice.visible ? authChoice.currentIndex >= 0 : authCode.text.trim().length > 0
        onClicked: {
            ai.authReply(authChoice.visible ? authChoice.currentValue : authCode.text);
            authCode.clear();
        }
    }
}
