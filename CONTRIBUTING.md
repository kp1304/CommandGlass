# Colaborar con CommandGlass

¡Gracias por querer ayudar! CommandGlass es un proyecto de la comunidad: las ideas, los avisos de fallos y el código son bienvenidos.

*English below.*

## Permiso para colaborar

El código tiene la licencia [PolyForm Strict 1.0.0](LICENSE.md), que no permite vender CommandGlass, redistribuirlo ni publicar versiones modificadas. Para que puedas colaborar, hay un permiso adicional:

Puedes hacer un fork de este repositorio en GitHub, mantenerlo allí y hacer cambios en el código **solo para**:

1. proponer esos cambios al repositorio oficial de CommandGlass (<https://github.com/robertogeek/CommandGlass>) mediante un pull request; y
2. construir, usar y probar esos cambios en tus propios equipos mientras preparas la colaboración.

Este permiso **no** te deja distribuir el programa ni tus cambios de ninguna otra forma: ni publicar instaladores, ejecutables o versiones modificadas, ni usarlos con fines comerciales.

Al enviar un pull request confirmas que tienes derecho a enviar ese código y aceptas que Roberto Romero Pérez pueda incluirlo en CommandGlass y usarlo, modificarlo y distribuirlo con estas condiciones o con cualquier licencia futura del proyecto. Saldrás en las notas de la versión, en la ventana de Novedades de la app y en la lista de [colaboradores del README](README.md#colaboradores--contributors).

## Nombre y logo

El nombre «CommandGlass» y su logo son de Roberto Romero Pérez. La licencia no da ningún derecho a usarlos, y no se pueden usar para dar nombre a otro programa ni para promocionarlo.

El texto que vale legalmente es el inglés de [LICENSE.md](LICENSE.md); este es una traducción.

## Cómo enviar un cambio

- **Para cambios grandes, cuéntalo antes** en un issue o en el [Discord](https://robertogeek.com/CommandGlass/discord), así no trabajas en algo que luego no encaje.
- **Mejor varios pull requests pequeños** que uno enorme: uno por función o por arreglo.
- **Todos los textos de la interfaz, en español y en inglés** (en el código, `t('…', '…')` o `tx('…', '…')`).
- **Los nombres propios del juego no se traducen**: sitios, naves, objetos, facciones…
- **Solo lectura**: CommandGlass lee el `Game.log` y los archivos del juego, pero nunca los modifica, ni toca la memoria o el proceso del juego.
- **Antes de enviarlo**, comprueba que pasan `npm test` y `npm run typecheck`.
- **Mantén la marca y la comunidad**: el nombre CommandGlass y los enlaces al Discord y a las donaciones son parte del proyecto.

---

# Contributing to CommandGlass

Thanks for wanting to help! CommandGlass is a community project: ideas, bug reports and code are all welcome.

## Permission to contribute

The code is under the [PolyForm Strict 1.0.0](LICENSE.md) license, which doesn't allow selling CommandGlass, redistributing it or publishing modified versions. So that you can contribute, there is an additional permission (its legal text is at the top of [LICENSE.md](LICENSE.md)):

You may fork this repository on GitHub, keep that fork there and make changes to the code **only to**:

1. propose those changes to the official CommandGlass repository (<https://github.com/robertogeek/CommandGlass>) through a pull request; and
2. build, run and test those changes on your own computers while you prepare the contribution.

This permission does **not** let you distribute the software or your changes in any other way: no publishing installers, binaries or modified versions, and no commercial use.

By submitting a pull request you confirm that you have the right to submit that code, and you agree that Roberto Romero Pérez may include it in CommandGlass and use, modify and distribute it under these terms or under any future license of the project. You'll be credited in the release notes, in the app's What's new window and in the [README contributors list](README.md#colaboradores--contributors).

## Name and logo

The name "CommandGlass" and its logo belong to Roberto Romero Pérez. The license grants no right to use them, and they may not be used to name or promote any other software.

## How to send a change

- **For big changes, talk about it first** in an issue or on [Discord](https://robertogeek.com/CommandGlass/discord), so you don't work on something that won't fit.
- **Several small pull requests are better** than one huge one: one per feature or fix.
- **Every UI text in both Spanish and English** (in the code, `t('…', '…')` or `tx('…', '…')`).
- **Proper names from the game are never translated**: places, ships, items, factions…
- **Read-only**: CommandGlass reads `Game.log` and the game files but never modifies them, and never touches the game's memory or process.
- **Before sending it**, make sure `npm test` and `npm run typecheck` pass.
- **Keep the brand and the community**: the CommandGlass name and the Discord and donation links are part of the project.
