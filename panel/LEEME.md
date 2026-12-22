# MASSIVE CAMARAS · panel

Archivo único, sin build ni dependencias que instalar.

## Configurar

En `index.html`, arriba del todo:

```js
const SUPABASE_URL  = 'https://xxxxx.supabase.co';
const SUPABASE_ANON = 'eyJ...';   // la anon public, NUNCA la service_role
```

Para que una instalación use otro proyecto sin tocar ese archivo, crea
`config.local.js` aquí al lado (no se sube a git):

```js
window.MASSIVE_PANEL = { supabaseUrl: 'https://xxxxx.supabase.co', supabaseAnon: 'sb_publishable_...' };
```

La anon key es pública por diseño; lo que protege los datos es el RLS del
esquema, que filtra por hotel según quién inició sesión.

## Publicar en Vercel

    npx vercel --prod

O arrastrando esta carpeta a vercel.com/new. No hay framework que elegir:
es HTML estático.

## Modo demostración

    index.html?demo=1

Llena el panel con datos verosímiles sin tocar Supabase. Para enseñarle el
producto a un cliente antes de instalar nada.

## Desarrollo local

    node servir.js        # http://localhost:5173
