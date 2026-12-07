use jni::JNIEnv;
use jni::objects::{JClass, JString};
use jni::sys::jstring;

/// Point d'entrée JNI appelé par `sh.paseo.ondevice.IrisTexteBridge.preparerDocument`.
#[unsafe(no_mangle)]
pub extern "system" fn Java_sh_paseo_ondevice_IrisTexteBridge_preparerDocument<'local>(
    mut env: JNIEnv<'local>,
    _class: JClass<'local>,
    markdown: JString<'local>,
) -> jstring {
    let input: String = match env.get_string(&markdown) {
        Ok(s) => s.into(),
        Err(_) => return std::ptr::null_mut(),
    };
    let out = iris_texte::preparer_document(&input);
    match env.new_string(&out) {
        Ok(s) => s.into_raw(),
        Err(_) => std::ptr::null_mut(),
    }
}
