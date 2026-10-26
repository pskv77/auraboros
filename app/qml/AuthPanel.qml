import QtQuick
import QtQuick.Controls
import QtQuick.Layouts

ColumnLayout {
    id: authPanel
    required property var controller
    readonly property var viewData: controller && controller.data ? controller.data : ({
                                                                                         auth: {},
                                                                                         busy: false
                                                                                     })
    property bool promptAllowsEmpty: !!viewData.auth.prompt
                                     && viewData.auth.prompt.optional === true
    property bool promptInputValid: authChoice.visible ? authChoice.currentIndex >= 0 :
                                                         promptAllowsEmpty
                                                         || authCode.text.trim().length > 0
    function submitPrompt() {
        if (!promptInputValid)
            return;
        controller.authReply(authChoice.visible ? authChoice.currentValue : authCode.text);
        authCode.clear();
    }
    visible: !!viewData.auth.message || !!viewData.auth.promptId
    spacing: 16
    Text {
        font.family: workspace.font
        Layout.fillWidth: true
        text: authPanel.viewData.auth.message || ""
        color: "#b0b0b0"
        font.pixelSize: 13
        wrapMode: Text.WordWrap
        lineHeight: 1.5
    }
    RowLayout {
        ActionButton {
            visible: !!authPanel.viewData.auth.url
            text: "Открыть страницу входа ↗"
            onClicked: authPanel.controller.openAuth()
        }
        ActionButton {
            visible: authPanel.viewData.busy
            text: "Отменить вход"
            onClicked: authPanel.controller.cancel()
        }
    }
    MonoCombo {
        id: authChoice
        visible: !!authPanel.viewData.auth.promptId && authPanel.viewData.auth.prompt
                 && authPanel.viewData.auth.prompt.type
                 === "select"
        Layout.fillWidth: true
        model: authPanel.viewData.auth.prompt ? authPanel.viewData.auth.prompt.options || [] : []
        textRole: "label"
        valueRole: "id"
    }
    TextField {
        id: authCode
        objectName: "auth-input"
        Layout.fillWidth: true
        implicitHeight: 45
        visible: !!authPanel.viewData.auth.promptId && authPanel.viewData.auth.prompt
                 && authPanel.viewData.auth.prompt.type
                 !== "select"
        placeholderText: authPanel.viewData.auth.prompt ? authPanel.viewData.auth.prompt.placeholder
                                                          || "Код или URL из браузера" : ""
        echoMode: authPanel.viewData.auth.prompt
                  && authPanel.viewData.auth.prompt.type === "secret" ? TextInput.Password :
                                                                        TextInput.Normal
        color: "#dddddd"
        placeholderTextColor: "#666666"
        padding: 14
        background: Rectangle {
            color: "#101010"
            radius: 5
        }
        onAccepted: authPanel.submitPrompt()
    }
    ActionButton {
        objectName: "auth-continue"
        visible: !!authPanel.viewData.auth.promptId
        text: "Продолжить"
        primary: true
        enabled: authPanel.promptInputValid
        onClicked: authPanel.submitPrompt()
    }
}
