(module
  (import "host" "set_window_scale" (func $scale (param i32)))
  (import "host" "log" (func $log (param i32 i32)))
  (memory (export "memory") 1)
  (global $done (mut i32) (i32.const 0))
  (data (i32.const 0) "wide-windows on")
  (func (export "api_version") (result i32)
    (i32.const 1))
  (func (export "on_frame") (param $now i32)
    (if (i32.eqz (global.get $done))
      (then
        (call $scale (i32.const 2500))
        (call $log (i32.const 0) (i32.const 15))
        (global.set $done (i32.const 1))))))