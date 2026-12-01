{{- define "secret-santa.labels" -}}
app.kubernetes.io/name: secret-santa
app.kubernetes.io/instance: {{ .Release.Name }}
{{- end }}
