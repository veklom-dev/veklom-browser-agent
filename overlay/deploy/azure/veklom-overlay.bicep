@description('Azure Container Apps deployment for VEKLOM Native-State Governance Overlay sidecar')
param location string = resourceGroup().location
param appName string = 'veklom-native-state-overlay'
param containerImage string = 'ghcr.io/veklom-dev/veklom-agent-runtime:v1.1.0'

resource env 'Microsoft.App/managedEnvironments@2024-03-01' = {
  name: '${appName}-env'
  location: location
  properties: {}
}

resource app 'Microsoft.App/containerApps@2024-03-01' = {
  name: appName
  location: location
  properties: {
    managedEnvironmentId: env.id
    configuration: {
      ingress: { external: false, targetPort: 4730, transport: 'auto' }
    }
    template: {
      containers: [
        {
          name: 'overlay'
          image: containerImage
          resources: { cpu: json('0.25'), memory: '0.5Gi' }
          env: [{ name: 'PORT', value: '4730' }, { name: 'NODE_ENV', value: 'production' }]
        }
      ]
      scale: { minReplicas: 1, maxReplicas: 5 }
    }
  }
}
