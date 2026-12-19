if(NOT TARGET kolibri-android::kolibri)
add_library(kolibri-android::kolibri STATIC IMPORTED)
set_target_properties(kolibri-android::kolibri PROPERTIES
    IMPORTED_LOCATION "/home/pea/.gradle/caches/9.4.1/transforms/fb26b0046ddf544503e936a8a60f34c2/transformed/kolibri-android-0.3.0/prefab/modules/kolibri/libs/android.x86_64/libkolibri.a"
    INTERFACE_INCLUDE_DIRECTORIES "/home/pea/.gradle/caches/9.4.1/transforms/fb26b0046ddf544503e936a8a60f34c2/transformed/kolibri-android-0.3.0/prefab/modules/kolibri/include"
    INTERFACE_LINK_LIBRARIES ""
)
endif()

