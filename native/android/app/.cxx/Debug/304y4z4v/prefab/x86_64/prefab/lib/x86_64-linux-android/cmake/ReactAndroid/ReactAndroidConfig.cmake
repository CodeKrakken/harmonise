if(NOT TARGET ReactAndroid::hermestooling)
add_library(ReactAndroid::hermestooling SHARED IMPORTED)
set_target_properties(ReactAndroid::hermestooling PROPERTIES
    IMPORTED_LOCATION "/home/pea/.gradle/caches/9.4.1/transforms/a7b20466758a3c79a2ea4f3213e35d15/transformed/react-android-0.88.2-debug/prefab/modules/hermestooling/libs/android.x86_64/libhermestooling.so"
    INTERFACE_INCLUDE_DIRECTORIES "/home/pea/.gradle/caches/9.4.1/transforms/a7b20466758a3c79a2ea4f3213e35d15/transformed/react-android-0.88.2-debug/prefab/modules/hermestooling/include"
    INTERFACE_LINK_LIBRARIES ""
)
endif()

if(NOT TARGET ReactAndroid::jsi)
add_library(ReactAndroid::jsi SHARED IMPORTED)
set_target_properties(ReactAndroid::jsi PROPERTIES
    IMPORTED_LOCATION "/home/pea/.gradle/caches/9.4.1/transforms/a7b20466758a3c79a2ea4f3213e35d15/transformed/react-android-0.88.2-debug/prefab/modules/jsi/libs/android.x86_64/libjsi.so"
    INTERFACE_INCLUDE_DIRECTORIES "/home/pea/.gradle/caches/9.4.1/transforms/a7b20466758a3c79a2ea4f3213e35d15/transformed/react-android-0.88.2-debug/prefab/modules/jsi/include"
    INTERFACE_LINK_LIBRARIES ""
)
endif()

if(NOT TARGET ReactAndroid::reactnative)
add_library(ReactAndroid::reactnative SHARED IMPORTED)
set_target_properties(ReactAndroid::reactnative PROPERTIES
    IMPORTED_LOCATION "/home/pea/.gradle/caches/9.4.1/transforms/a7b20466758a3c79a2ea4f3213e35d15/transformed/react-android-0.88.2-debug/prefab/modules/reactnative/libs/android.x86_64/libreactnative.so"
    INTERFACE_INCLUDE_DIRECTORIES "/home/pea/.gradle/caches/9.4.1/transforms/a7b20466758a3c79a2ea4f3213e35d15/transformed/react-android-0.88.2-debug/prefab/modules/reactnative/include"
    INTERFACE_LINK_LIBRARIES ""
)
endif()

