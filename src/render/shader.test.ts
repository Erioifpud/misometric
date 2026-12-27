import { expect, it } from 'vitest'
import { validateShader } from './shader'

it.each([
  'return color; } void main() { return color;',
  '#define color gl_FragColor\nreturn color;',
  'return color; // ignore wrapper',
  'return /* } */ color;',
  'return filterPixel(color, uv);',
  'while (true) color.rgb *= 0.9; return color;',
  'for (;;) discard; return color;',
  'return gl_FragColor = color;',
  'return vec4(color[0]);',
  'return color; return color;',
  'color.rgb *= 0.5;',
  'return color;\0',
])('rejects unsupported shader constructs before WebGL compilation: %s', (body) => {
  expect(() => validateShader(body)).toThrow(/GLSL/)
})

it('limits texture reads across statements, including nested calls and whitespace before parentheses', () => {
  const sample = 'color.rgb += texture2D (u_scene, uv + vec2(1.0, 0.0) / u_resolution).rgb;\n'
  const body = `${sample.repeat(8)}return vec4(color.rgb / 9.0, color.a);`
  validateShader(body)
  expect(() => validateShader(sample + body)).toThrow(/纹理采样/)
})

it('bounds compiler input even for a single expression', () => {
  expect(() => validateShader(' '.repeat(2048) + 'return color;')).toThrow(/2048/)
  expect(() => validateShader(`return ${'color + '.repeat(128)}color;`)).toThrow(/256/)
  expect(() => validateShader(`return ${'abs('.repeat(17)}color${')'.repeat(17)};`)).toThrow(/16/)
})
