import QtQuick
import QtQuick.Controls

Button {
    id: control
    property bool primary: false
    property bool quiet: false
    property color accent: "#e6e6e6"
    readonly property string workspaceFont: workspace ? workspace.font : "JetBrainsMono Nerd Font"
    implicitHeight: 34
    leftPadding: 12
    rightPadding: 12
    hoverEnabled: true
    font.pixelSize: 11
    font.family: control.workspaceFont
    font.weight: Font.Normal
    contentItem: Text {
        text: control.text
        textFormat: Text.PlainText
        font: control.font
        elide: Text.ElideRight
        color: !control.enabled ? "#414141" : control.primary ? "#090909" : control.hovered
                                                                ? "#f0f0f0" : "#909090"
        horizontalAlignment: Text.AlignHCenter
        verticalAlignment: Text.AlignVCenter
    }
    background: Rectangle {
        radius: 5
        color: control.primary ? (control.hovered ? "#ffffff" : control.accent) : control.hovered ? "#141414" :
                                                                                                    "transparent"
    }
}
