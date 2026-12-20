// UNBUILT. Library module that exposes the TarazuNearby Capacitor plugin. Add to the Capacitor Android project: include(":tarazu-nearby") and implementation(project(":tarazu-nearby")).
plugins { id("com.android.library"); id("org.jetbrains.kotlin.android") }
android {
    namespace = "app.tarazu.nearby"
    compileSdk = 35
    defaultConfig { minSdk = 23 }                       // Nearby Connections needs Google Play services; phones without them cannot use this path
    compileOptions { sourceCompatibility = JavaVersion.VERSION_17; targetCompatibility = JavaVersion.VERSION_17 }
    kotlinOptions { jvmTarget = "17" }
}
dependencies {
    implementation("com.google.android.gms:play-services-nearby:19.3.0")
    compileOnly(project(":capacitor-android"))
}
