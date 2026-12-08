// Pas de console noire derrière la fenêtre sous Windows (version publiée).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    comptabilite_lib::run()
}
